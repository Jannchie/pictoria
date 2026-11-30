"""The one way a handler reads its payload: checked against ``tasks.ts`` first.

Every task payload crosses a process boundary as JSON, and its shape is pinned
by ``packages/contracts/src/tasks.ts`` (and the fixtures under
``packages/contracts/fixtures/tasks/``). A handler that indexed the dict
directly would turn a renamed field into a bare ``KeyError`` somewhere in the
middle of its work; :func:`require` turns it into a :class:`PayloadContractError`
before any work starts.
"""

from __future__ import annotations


class PayloadContractError(TypeError):
    """A payload that does not match ``packages/contracts/src/tasks.ts``.

    Raised *before* any per-item work, so it fails the whole task instead of
    coming back as per-item ``failures``. That distinction is the point: TS
    writes failures into ``post_process_failures``, a permanent blacklist, and a
    renamed field is a bug in the code, not in the images -- one deploy with a
    typo must not blacklist every post the scheduler offers.

    A ``TypeError`` rather than a ``ValueError`` on purpose: the per-item paths
    catch ``ValueError`` (an escaping path), and a contract error must never be
    swallowed by one of those.
    """


#: A contract field's accepted JSON type(s), as Python types.
FieldTypes = type | tuple[type, ...]

#: A JSON number: TS's ``number`` arrives as either.
NUMBER: tuple[type, ...] = (int, float)


def require(item: object, fields: dict[str, FieldTypes], *, where: str) -> None:
    """Check ``item`` carries every contract field with the right JSON type.

    ``bool`` is a subclass of ``int`` in Python, so an ``int`` field rejects
    booleans explicitly -- ``{"postId": true}`` is a contract error, not post 1.
    Extra keys are allowed: an additive change on the TS side must not take the
    worker down before it is redeployed. Optional fields are not listed here;
    the handler reads them with ``.get``.
    """
    if not isinstance(item, dict):
        msg = f"{where}: expected an object, got {type(item).__name__}"
        raise PayloadContractError(msg)
    for key, expected in fields.items():
        if key not in item:
            msg = f"{where}: missing field {key!r}"
            raise PayloadContractError(msg)
        value = item[key]
        accepted = expected if isinstance(expected, tuple) else (expected,)
        if not isinstance(value, accepted) or (isinstance(value, bool) and bool not in accepted):
            msg = f"{where}: field {key!r} has type {type(value).__name__}"
            raise PayloadContractError(msg)


def require_each(items: list, fields: dict[str, FieldTypes], *, where: str = "items") -> None:
    """:func:`require` on every element of a payload list, named ``where[i]`` in errors."""
    for i, item in enumerate(items):
        require(item, fields, where=f"{where}[{i}]")
