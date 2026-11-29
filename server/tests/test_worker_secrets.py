"""``server/.env`` hands the worker its secrets and nothing else.

The API loads no dotenv, so a path variable written into ``.env`` must not move
the worker either -- or the two processes disagree about where the library is.
"""

from __future__ import annotations

import os
from typing import TYPE_CHECKING

import pytest

from paths import db_path, target_dir, tasks_db_path
from worker import importers, main

if TYPE_CHECKING:
    from pathlib import Path

PATH_VARS = ("PICTORIA_TARGET_DIR", "DB_PATH", "TASKS_DB_PATH")


@pytest.fixture(autouse=True)
def clean(monkeypatch: pytest.MonkeyPatch) -> None:
    for var in (*PATH_VARS, "DANBOORU_API_KEY", "DANBOORU_USER_NAME"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setattr(importers, "_danbooru_credentials", ("", ""))
    monkeypatch.setattr(importers, "_danbooru_client", None)


def _env_file(tmp_path: Path, **values: str) -> Path:
    env = tmp_path / ".env"
    env.write_text("".join(f"{k}={v}\n" for k, v in values.items()), encoding="utf-8")
    return env


def test_path_variables_in_the_env_file_do_not_move_the_worker(tmp_path: Path) -> None:
    root = tmp_path / "lib"
    before = (target_dir(), db_path(), tasks_db_path(root))
    elsewhere = tmp_path / "elsewhere"
    env = _env_file(
        tmp_path,
        PICTORIA_TARGET_DIR=str(elsewhere),
        DB_PATH=str(elsewhere / "pictoria.sqlite"),
        TASKS_DB_PATH=str(elsewhere / "tasks.sqlite"),
    )

    main._read_secrets(env)

    assert (target_dir(), db_path(), tasks_db_path(root)) == before
    assert not any(var in os.environ for var in PATH_VARS)


def test_danbooru_credentials_come_from_the_env_file(tmp_path: Path) -> None:
    main._read_secrets(_env_file(tmp_path, DANBOORU_API_KEY="k", DANBOORU_USER_NAME="u"))

    assert importers._danbooru_credentials == ("k", "u")


def test_a_real_environment_variable_still_wins(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("DANBOORU_API_KEY", "from-env")

    main._read_secrets(_env_file(tmp_path, DANBOORU_API_KEY="from-file", DANBOORU_USER_NAME="u"))

    assert importers._danbooru_credentials == ("from-env", "u")


def test_a_missing_env_file_leaves_empty_credentials(tmp_path: Path) -> None:
    main._read_secrets(tmp_path / "absent.env")

    assert importers._danbooru_credentials == ("", "")
