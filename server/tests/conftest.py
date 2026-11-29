"""Suite-wide setup: decode images with the settings the worker process uses."""

from __future__ import annotations

from utils import configure_pil


def pytest_configure() -> None:
    # The worker calls this from ``_configure_process``; without it here, a test
    # would see PIL's defaults (or whatever an earlier import left behind).
    configure_pil()
