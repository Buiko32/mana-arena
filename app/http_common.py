"""Shared request validation and tournament lookups."""
from __future__ import annotations

from fastapi import HTTPException, Request
from . import engine
from .db import Database

SESSION_COOKIE = "mana_session"
CSRF_COOKIE = "mana_csrf"
CSRF_HEADER = "X-CSRF-Token"


def _detail(status: int, message: str, **extra):
    raise HTTPException(status_code=status, detail={"message": message, **extra})


async def _json(request: Request) -> dict:
    try:
        value = await request.json()
    except Exception:
        _detail(422, "Il corpo JSON non è valido.")
    if not isinstance(value, dict):
        _detail(422, "Il corpo della richiesta deve essere un oggetto JSON.")
    return value


def _cfg(value: dict) -> dict:
    if isinstance(value, dict) and (
        len(str(value.get("name", ""))) > 120
        or len(str(value.get("game_format", ""))) > 80
        or len(str(value.get("description", ""))) > 4000
    ):
        _detail(422, "Nome, formato o descrizione superano la lunghezza consentita.")
    try:
        engine.validate_config(value)
    except ValueError as exc:
        _detail(422, str(exc))
    return value


def _row_tournament(conn, tid):
    item = Database.get_tournament(conn, tid)
    if not item:
        _detail(404, "Torneo non trovato.")
    return item
