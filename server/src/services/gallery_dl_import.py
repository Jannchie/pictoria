"""Fetch a creator/tag page's metadata via gallery-dl and download the images.

gallery-dl is used purely as a multi-site metadata extractor: `gallery-dl -j`
dumps every entry's metadata to stdout (nothing written to disk). We filter to
images and download the new ones ourselves (``download.download_file``, into
target_dir/<category>/<creator>/). Deduping against the library and persisting
posts + tags happen in TS -- ``worker/importers.py`` is the seam. (Original design doc:
2026-06-03-gallery-dl-creator-fetch-design.md, retired from docs/ once
implemented -- recover it from git history if needed.)
"""

from __future__ import annotations

import concurrent.futures
import json
import logging
import re
import subprocess
import sys
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

import httpx

from download import download_file
from utils import SUPPORTED_IMAGE_EXTS, rating_to_int, resolve_source

if TYPE_CHECKING:
    from collections.abc import Sequence
    from pathlib import Path

# gallery-dl message type for "a downloadable file" (url + metadata). Confirmed
# against real yande.re -j output: [3, "<url>", {meta}]; type 2 (Directory) is
# ignored so each file yields exactly one entry.
_MSG_URL = 3

logger = logging.getLogger(__name__)


_HTTP_URL = re.compile(r"^https?://", re.IGNORECASE)


def run_gallery_dl_json(url: str, *, config_path: str | None = None) -> list[tuple[str, dict[str, Any]]]:
    """Run `gallery-dl -j <url>` and return [(download_url, metadata), ...].

    Never raises: a non-zero exit (CF 403, bad URL, AuthRequired) or unparseable
    stdout logs a warning and yields [] so the driver can continue to the next
    creator. Invoked as ``python -m gallery_dl`` (current interpreter) so it
    doesn't depend on a console-script being on PATH.
    """
    # The URL comes from an HTTP query string. Only http(s) reaches gallery-dl
    # (the TS route checks too; this is the worker's own line), and ``--`` ends
    # option parsing so a value like ``--exec=...`` / ``-o key=value`` can never be
    # read as a flag.
    if not _HTTP_URL.match(url):
        logger.warning("gallery-dl: refusing non-http(s) url %r", url)
        return []
    cmd = [sys.executable, "-m", "gallery_dl", "-j"]
    if config_path:
        cmd += ["--config", config_path]
    cmd += ["--", url]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, check=False)  # noqa: S603
    except FileNotFoundError:
        logger.error("gallery-dl not found; is it installed in this environment?")  # noqa: TRY400 -- the message is the whole story
        return []
    if proc.returncode != 0:
        logger.warning("gallery-dl failed for %s (exit %d): %s", url, proc.returncode, proc.stderr.strip()[:200])
        return []
    try:
        messages = json.loads(proc.stdout)
    except (json.JSONDecodeError, ValueError) as exc:
        logger.warning("gallery-dl produced unparseable JSON for %s: %s", url, exc)
        return []
    return [
        (msg[1], msg[2])
        for msg in messages
        if isinstance(msg, list) and len(msg) >= 3 and msg[0] == _MSG_URL  # noqa: PLR2004
    ]


# Booru tag-field name (in gallery-dl metadata) -> our canonical group name.
# Confirmed in Task 3: gelbooru/danbooru expose these per-category fields;
# moebooru (yande.re/konachan) only has a flat `tags`, handled by the fallback
# in parse_entry (everything lands in "general").
_BOORU_TAG_FIELDS: dict[str, str] = {
    "tags_artist": "artist",
    "tags_character": "character",
    "tags_copyright": "copyright",
    "tags_general": "general",
    "tags_metadata": "meta",
}


@dataclass
class GalleryDLItem:
    download_url: str
    file_name: str  # posts.file_name (no extension)
    extension: str  # lowercase, no dot
    source: str  # resolved (registered or fallback)
    category: str  # gallery-dl category (e.g. yandere, kemono)
    creator: str  # search tag / username -> directory
    rating: int
    published_at: str | None
    tags_by_category: dict[str, list[str]] = field(default_factory=dict)


def parse_entry(download_url: str, meta: dict, *, fallback_url: str) -> GalleryDLItem | None:
    """Normalise one (url, metadata) into a GalleryDLItem; non-image -> None."""
    ext = str(meta.get("extension", "")).lower().lstrip(".")
    if ext not in SUPPORTED_IMAGE_EXTS:
        return None
    post_id = str(meta.get("id") or "").strip()
    file_name = post_id or str(meta.get("filename") or "").strip()
    if not file_name:
        return None
    # Kemono-style multi-file posts: every attachment shares the post `id` and
    # only `num` (1-based) differs — suffix it or the (file_path, file_name,
    # extension) upsert collapses the whole post into one row. Boorus have no
    # `num`, so their names stay as the bare id.
    num = meta.get("num")
    if post_id and num is not None:
        file_name = f"{post_id}_{num}"

    tags_by_category: dict[str, list[str]] = {}
    for meta_field, group in _BOORU_TAG_FIELDS.items():
        raw = meta.get(meta_field)
        if raw:
            tags_by_category[group] = str(raw).split()
    # moebooru fallback: only a flat `tags` string, no per-category fields.
    if not tags_by_category:
        flat = meta.get("tags")
        if flat:
            tags_by_category["general"] = str(flat).split()

    creator = (
        str(
            meta.get("search_tags") or meta.get("username") or meta.get("user") or "misc",
        ).strip()
        or "misc"
    )

    return GalleryDLItem(
        download_url=download_url,
        file_name=file_name,
        extension=ext,
        source=resolve_source(meta.get("source"), fallback_url),
        category=str(meta.get("category", "misc")),
        creator=creator,
        rating=rating_to_int(meta.get("rating")),
        published_at=meta.get("date") or meta.get("created_at"),
        tags_by_category=tags_by_category,
    )


def build_tag_to_group(item: GalleryDLItem, type_to_group_id: dict[str, int]) -> dict[str, int]:
    """Flatten the item's per-category tags into {tag_name: group_id}.

    Tags whose category isn't in type_to_group_id are dropped (shouldn't happen
    with the five canonical groups). Kemono items carry no categorised tags, so
    this returns {} and auto-tagging fills them in later.
    """
    out: dict[str, int] = {}
    for group_name, names in item.tags_by_category.items():
        gid = type_to_group_id.get(group_name)
        if gid is None:
            continue
        for name in names:
            out.setdefault(name, gid)
    return out


# Mirror danbooru's downloader: a curl-ish UA gets past naive UA blocks.
_DL_HEADERS = {"User-Agent": "curl/8.5.0"}


def download_items(
    items: Sequence[GalleryDLItem],
    save_dir: Path,
    *,
    headers: dict[str, str] | None = None,
    n_worker: int = 16,
    transport: httpx.BaseTransport | None = None,
) -> list[GalleryDLItem]:
    """Download each item's direct URL into save_dir/<file_name>.<extension>.

    headers lets Kemono pass cookies/UA (from gallery-dl.conf); defaults to a
    curl UA (enough for Booru CDNs). Returns the successfully downloaded items
    — callers must persist only these, so a failed download never produces a
    DB row without a file on disk (it stays "new" and is retried next run).

    Every transfer goes through :func:`download.download_file` (atomic
    ``.part`` + rename, retries, ``Content-Length`` check) on one shared client,
    so connections are reused across the batch. ``transport`` is for tests.
    """
    save_dir.mkdir(parents=True, exist_ok=True)
    hdrs = {**_DL_HEADERS, **(headers or {})}

    ok: list[GalleryDLItem] = []
    with (
        httpx.Client(headers=hdrs, follow_redirects=True, timeout=60.0, transport=transport) as client,
        concurrent.futures.ThreadPoolExecutor(max_workers=n_worker) as ex,
    ):
        futures = {ex.submit(download_file, client, it.download_url, save_dir / f"{it.file_name}.{it.extension}"): it for it in items}
        for fut in concurrent.futures.as_completed(futures):
            try:
                status = fut.result()
            except Exception:
                logger.exception("gallery-dl download raised")
                continue
            if status == "downloaded":
                ok.append(futures[fut])
    return ok
