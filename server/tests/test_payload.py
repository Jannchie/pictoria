"""``worker.payload``: the contract check every handler runs before any work."""

from __future__ import annotations

import pytest

from worker.payload import PayloadContractError, require, require_each


def test_require_rejects_a_bool_for_an_int_field() -> None:
    with pytest.raises(PayloadContractError, match="postId"):
        require({"postId": True}, {"postId": int}, where="item")


def test_require_each_names_the_offending_element() -> None:
    items = [{"postId": 1}, {"postId": "2"}]
    with pytest.raises(PayloadContractError, match=r"^items\[1\]: field 'postId'"):
        require_each(items, {"postId": int})


def test_require_each_accepts_an_empty_list() -> None:
    require_each([], {"postId": int})
