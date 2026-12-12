"""Admin auth routes."""
from __future__ import annotations

import json
import secrets
from fastapi import Depends, FastAPI, Request
from fastapi.responses import Response
from .auth import AuthManager, hash_password, valid_bootstrap_password
from .db import Database, MUTATION_LOCK
from .http_common import _detail, _json, SESSION_COOKIE, CSRF_COOKIE


def register_admin_auth(application: FastAPI, db, admin_session, admin_write):
    @application.post("/api/admin/login")
    async def login(request: Request, response: Response):
        body = await _json(request)
        user = body.get("username", "")
        passwd = body.get("password", "")
        if not isinstance(user, str) or not isinstance(passwd, str) or len(user) > 80 or len(passwd) > 1024:
            _detail(422, "Credenziali non valide.")
        key = f"{request.client.host if request.client else 'unknown'}:{user.casefold()}"
        auth: AuthManager = request.app.state.auth
        if not auth.allowed(key):
            _detail(429, "Troppi tentativi. Riprova tra poco.")
        with MUTATION_LOCK, db.transaction() as conn:
            admin = Database.admin_row(conn)
        valid = False
        if admin and secrets.compare_digest(user, admin["username"]):
            _, digest = hash_password(passwd, admin["salt"])
            valid = secrets.compare_digest(digest, admin["password_hash"])
        if not valid:
            auth.failed(key)
            _detail(401, "Credenziali non valide.")
        auth.succeeded(key)
        token, csrf, nonce, expires_at = auth.create_session(user)
        with MUTATION_LOCK, db.transaction() as conn:
            conn.execute("DELETE FROM sessions WHERE expires_at < strftime('%s','now')")
            conn.execute("INSERT INTO sessions(nonce,username,expires_at) VALUES(?,?,?)", (nonce, user, expires_at))
        response.set_cookie(SESSION_COOKIE, token, httponly=True, secure=auth.secure, samesite="lax", max_age=28800, path="/")
        response.set_cookie(CSRF_COOKIE, csrf, httponly=False, secure=auth.secure, samesite="lax", max_age=28800, path="/")
        return {"username": user, "csrf_token": csrf, "expires_in": 28800}

    @application.post("/api/admin/logout")
    def logout(request: Request, session=Depends(admin_write)):
        token = request.cookies.get(SESSION_COOKIE)
        request.app.state.auth.revoke(token)
        with MUTATION_LOCK, db.transaction() as conn:
            conn.execute("DELETE FROM sessions WHERE nonce=?", (session["nonce"],))
        response = Response(content=json.dumps({"ok": True}), media_type="application/json")
        response.delete_cookie(SESSION_COOKIE, path="/")
        response.delete_cookie(CSRF_COOKIE, path="/")
        return response

    @application.get("/api/admin/session")
    def session_status(session=Depends(admin_session)):
        return {"username": session["sub"], "csrf_token": session["csrf"], "expires_at": session["exp"]}

    @application.post("/api/admin/password")
    async def change_password(request: Request, session=Depends(admin_write)):
        body = await _json(request)
        current, new = body.get("current_password"), body.get("new_password")
        if not isinstance(current, str) or not isinstance(new, str) or len(new) > 1024 or not valid_bootstrap_password(new):
            _detail(422, "La nuova password deve contenere almeno 12 caratteri e non essere un segnaposto.")
        with MUTATION_LOCK, db.transaction() as conn:
            admin = Database.admin_row(conn)
            _, digest = hash_password(current, admin["salt"])
            if not secrets.compare_digest(digest, admin["password_hash"]):
                _detail(401, "Password attuale non valida.")
            if request.app.state.access.accepts(new):
                _detail(422, "Scegli una password amministratore diversa dalla password condivisa.")
            salt, digest = hash_password(new)
            conn.execute("UPDATE admin SET salt=?,password_hash=?,revision=revision+1 WHERE id=1", (salt, digest))
            conn.execute("DELETE FROM sessions")
        request.app.state.auth.revoke_all()
        response = Response(content=json.dumps({"ok": True}), media_type="application/json")
        response.delete_cookie(SESSION_COOKIE, path="/"); response.delete_cookie(CSRF_COOKIE, path="/")
        return response
