"""Local-cache-first loading for HuggingFace models.

transformers / huggingface_hub validate etags over the network on *every*
``from_pretrained`` even when the model is fully cached locally — a slow round
trip to huggingface.co (and a flood of httpx INFO logs). ``local_files_only=
True`` skips all that network access; on a genuine cache miss it raises
``OSError`` (transformers wraps the offline failure; huggingface_hub's
``LocalEntryNotFoundError`` subclasses ``OSError`` too), which we catch to retry
online and download once.
"""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING, TypeVar

if TYPE_CHECKING:
    from collections.abc import Callable

T = TypeVar("T")

log = logging.getLogger(__name__)


def load_local_first(loader: Callable[..., T], repo_id: str, *args: object, **kwargs: object) -> T:
    """Call ``loader(repo_id, *args, local_files_only=True, **kwargs)``, online only on a miss.

    ``loader`` is anything that takes the hub's ``local_files_only`` flag:
    ``AutoModel.from_pretrained`` / ``AutoProcessor.from_pretrained``, or
    ``huggingface_hub.hf_hub_download`` for a single file (``filename=...``).
    """
    try:
        return loader(repo_id, *args, local_files_only=True, **kwargs)
    except OSError:
        filename = kwargs.get("filename")
        log.info("HF %r%s not in local cache; downloading from the hub...", repo_id, f" ({filename})" if filename else "")
        return loader(repo_id, *args, **kwargs)
