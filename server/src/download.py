"""The one way an importer puts downloaded bytes into the library.

Both importers (Danbooru and gallery-dl) go through :func:`download_file`, so
both get the same guarantees:

* **Atomic.** The body streams into ``<target>.part`` and is renamed onto the
  target only once complete. A dropped connection or a killed process can never
  leave a half-written file at the final path -- which the importers' "already
  on disk" checks would treat as done forever. That is how permanently truncated
  library images were produced, back when a download was a bare ``write_bytes``.
* **Verified.** The byte count is checked against ``expected_size`` when the
  caller knows it (Danbooru's API reports the original's ``file_size``), else
  against ``Content-Length`` when the response is not content-encoded.
* **Retried.** A short body, a 5xx or a network error costs one of ``retries``
  content attempts; other 4xx are permanent and fail at once.

Rate limiting is the caller's business through an optional :class:`Gate`
(Danbooru's ``_Throttle``): with one, a 403/429 is waited out on the gate's own
patience and does *not* consume a content attempt -- being turned away says
nothing about whether this file is satisfiable. Without one, a 403/429 is just
another retryable attempt, after a short exponential pause so a host that is
turning us away isn't hit again at once by every download thread.
"""

from __future__ import annotations

import logging
import time
from typing import TYPE_CHECKING, Literal, Protocol

import httpx

if TYPE_CHECKING:
    from pathlib import Path

log = logging.getLogger(__name__)

#: The statuses a host uses to turn a client away (donmai.us uses both, on its
#: API and its CDN).
RATE_LIMITED = (httpx.codes.FORBIDDEN, httpx.codes.TOO_MANY_REQUESTS)

Attempt = Literal["ok", "retry", "throttled", "failed"]

#: Pause before retrying a 403/429 when there is no gate: 0.5 s, then 1 s, ...
UNGATED_THROTTLE_BACKOFF_S = 0.5


class Gate(Protocol):
    """The rate-limit gate :func:`download_file` can wait on (``danbooru._Throttle``)."""

    def wait(self) -> None: ...
    def report_blocked(self) -> float: ...
    def report_ok(self) -> None: ...
    def patience_deadline(self) -> float: ...
    def out_of_patience(self, deadline: float) -> bool: ...


def _expected_length(response: httpx.Response, expected_size: int | None) -> int | None:
    if expected_size:
        return expected_size
    # ``iter_bytes`` yields *decoded* bytes, so a content-encoded body's length
    # has nothing to do with the header.
    if response.headers.get("content-encoding"):
        return None
    raw = response.headers.get("content-length")
    return int(raw) if raw and raw.isdigit() else None


def _attempt(  # noqa: PLR0913 -- the loop's state, passed down rather than shared
    client: httpx.Client,
    url: str,
    part_path: Path,
    *,
    expected_size: int | None,
    label: str,
    attempt: int,
    retries: int,
) -> Attempt:
    """One streaming GET into ``part_path``, verified. Reports; never raises for HTTP."""
    try:
        log.debug("Downloading %s, attempt %d/%d", label, attempt + 1, retries)
        with client.stream("GET", url) as response:
            status = response.status_code
            if status in RATE_LIMITED:
                response.read()
                return "throttled"
            # Other 4xx (404/410/...) are permanent: don't waste retries.
            if httpx.codes.BAD_REQUEST <= status < httpx.codes.INTERNAL_SERVER_ERROR:
                log.warning("%s HTTP %d; not retryable", label, status)
                return "failed"
            response.raise_for_status()
            expected = _expected_length(response, expected_size)
            written = 0
            with part_path.open("wb") as f:
                for chunk in response.iter_bytes():
                    f.write(chunk)
                    written += len(chunk)
    except httpx.HTTPStatusError as exc:
        log.warning("%s server error %d on attempt %d/%d", label, exc.response.status_code, attempt + 1, retries)
        return "retry"
    except httpx.RequestError as exc:
        log.warning("%s network error on attempt %d/%d: %s", label, attempt + 1, retries, exc)
        return "retry"
    # End-to-end truncation check: a short body that slipped past the transport
    # layer (a connection torn down at a chunk boundary) is caught here.
    if expected and written != expected:
        log.warning("%s truncated: got %d of %d bytes (attempt %d/%d); retrying", label, written, expected, attempt + 1, retries)
        return "retry"
    return "ok"


def download_file(  # noqa: PLR0913 -- every knob is keyword-only and has a default
    client: httpx.Client,
    url: str,
    target: Path,
    *,
    expected_size: int | None = None,
    retries: int = 3,
    gate: Gate | None = None,
    label: str | None = None,
) -> Literal["downloaded", "failed"]:
    """Fetch ``url`` to ``target`` atomically (see the module docstring).

    Overwrites ``target`` if it exists; "already on disk, skip" is the caller's
    decision. On failure nothing is left at ``target`` or at its ``.part``.
    """
    label = label or url
    part_path = target.with_name(target.name + ".part")
    # Two budgets, not one. ``attempt`` counts attempts that told us something
    # about this file (a truncated body, a 5xx, a dropped connection); the
    # gate's deadline covers the times we were turned away before learning
    # anything.
    started = time.monotonic()
    deadline = gate.patience_deadline() if gate is not None else None
    attempt = 0
    while attempt < retries:
        if gate is not None:
            gate.wait()
        outcome = _attempt(client, url, part_path, expected_size=expected_size, label=label, attempt=attempt, retries=retries)
        if outcome == "throttled" and gate is not None and deadline is not None:
            delay = gate.report_blocked()
            log.warning("%s rate-limited; cooling down %.1fs", label, delay)
            if gate.out_of_patience(deadline):
                break
            continue
        attempt += 1
        if outcome == "throttled" and attempt < retries:
            time.sleep(UNGATED_THROTTLE_BACKOFF_S * 2 ** (attempt - 1))
        if outcome in {"retry", "throttled"}:
            continue
        if outcome == "failed":
            break
        part_path.replace(target)  # atomic publish of a verified file
        if gate is not None:
            gate.report_ok()
        return "downloaded"
    part_path.unlink(missing_ok=True)  # don't leave a stale temp file behind
    log.warning("Gave up on %s after %d content attempts and %.0fs elapsed", label, attempt, time.monotonic() - started)
    return "failed"
