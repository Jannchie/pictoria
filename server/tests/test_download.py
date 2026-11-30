"""``download.download_file``: the atomic, verified, retried transfer both importers use.

No network: every client sits on an ``httpx.MockTransport``. The Danbooru-specific
gate behaviour (rate limits charged apart from content retries) is pinned
through ``DanbooruClient`` in ``test_danbooru_download.py``.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

import httpx

import download
from download import download_file

if TYPE_CHECKING:
    from pathlib import Path

BODY = b"y" * 2048


def _client(handler) -> httpx.Client:
    return httpx.Client(transport=httpx.MockTransport(handler))


def test_complete_download_lands_at_the_target_and_leaves_no_part(tmp_path: Path) -> None:
    target = tmp_path / "1.png"

    status = download_file(_client(lambda _req: httpx.Response(200, content=BODY)), "https://f/1.png", target, expected_size=len(BODY))

    assert status == "downloaded"
    assert target.read_bytes() == BODY
    assert [p.name for p in tmp_path.iterdir()] == ["1.png"]


def test_truncated_download_leaves_no_file_at_the_target(tmp_path: Path) -> None:
    target = tmp_path / "1.png"

    status = download_file(_client(lambda _req: httpx.Response(200, content=BODY[:100])), "https://f/1.png", target, expected_size=len(BODY))

    assert status == "failed"
    assert list(tmp_path.iterdir()) == []


def test_a_short_body_is_caught_by_content_length_when_no_size_is_given(tmp_path: Path) -> None:
    # The gallery-dl path knows no size up front; the header is what it checks.
    def handler(_req: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=BODY[:100], headers={"Content-Length": str(len(BODY))})

    assert download_file(_client(handler), "https://f/1.png", tmp_path / "1.png") == "failed"
    assert list(tmp_path.iterdir()) == []


def test_retry_after_a_truncation_and_a_5xx_succeeds(tmp_path: Path) -> None:
    script = [httpx.Response(200, content=BODY[:10]), httpx.Response(503), httpx.Response(200, content=BODY)]
    calls = {"n": 0}

    def handler(_req: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        return script[calls["n"] - 1]

    target = tmp_path / "1.png"
    assert download_file(_client(handler), "https://f/1.png", target, expected_size=len(BODY)) == "downloaded"
    assert calls["n"] == 3
    assert target.read_bytes() == BODY


def test_a_network_error_is_retried(tmp_path: Path) -> None:
    calls = {"n": 0}

    def handler(req: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] == 1:
            msg = "reset"
            raise httpx.ReadError(msg, request=req)
        return httpx.Response(200, content=BODY)

    assert download_file(_client(handler), "https://f/1.png", tmp_path / "1.png") == "downloaded"
    assert calls["n"] == 2


def test_a_404_is_permanent_and_not_retried(tmp_path: Path) -> None:
    calls = {"n": 0}

    def handler(_req: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        return httpx.Response(404)

    assert download_file(_client(handler), "https://f/1.png", tmp_path / "1.png") == "failed"
    assert calls["n"] == 1
    assert list(tmp_path.iterdir()) == []


def test_without_a_gate_a_rate_limit_backs_off_before_retrying(tmp_path: Path, monkeypatch) -> None:
    # The gallery-dl path has no gate and 16 threads on one client: retrying a
    # 429 at once would only hit the host that is turning us away harder.
    slept: list[float] = []
    monkeypatch.setattr(download.time, "sleep", slept.append)
    script = [httpx.Response(429), httpx.Response(403), httpx.Response(200, content=BODY)]
    calls = {"n": 0}

    def handler(_req: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        return script[calls["n"] - 1]

    assert download_file(_client(handler), "https://f/1.png", tmp_path / "1.png") == "downloaded"
    assert slept == [download.UNGATED_THROTTLE_BACKOFF_S, download.UNGATED_THROTTLE_BACKOFF_S * 2]


def test_exhausted_retries_fail_after_exactly_that_many_attempts(tmp_path: Path) -> None:
    calls = {"n": 0}

    def handler(_req: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        return httpx.Response(500)

    assert download_file(_client(handler), "https://f/1.png", tmp_path / "1.png", retries=2) == "failed"
    assert calls["n"] == 2
