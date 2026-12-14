"""FastAPI application for Mana Arena."""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import secrets
from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import Depends, FastAPI, Request
from fastapi.responses import FileResponse, Response
from starlette.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from .access import COOKIE as DEVICE_COOKIE, LIFETIME, DeviceAccess
from .life import router as life_router
from .live import LiveGames, router as live_router
from .auth import AuthManager, hash_password, valid_bootstrap_password
from .db import Database, MUTATION_LOCK
from .http_common import _detail, _json, SESSION_COOKIE, CSRF_COOKIE, CSRF_HEADER
from .routes_results import register_results
from .routes_pages import register_pages
from .routes_admin_auth import register_admin_auth
from .routes_profiles import register_profiles
from .routes_tournaments import register_tournaments
from .routes_maintenance import register_maintenance
from .routes_history import register_history
from .routes_ranking import register_ranking
from .routes_public_tournaments import register_public_tournaments

def create_app(*, data_dir=None, admin_username=None, admin_password=None, session_secret=None,
               cookie_secure=None, login_limit=5, allow_admin_result_override=False):
    """Create an isolated app; environment validation occurs in the lifespan."""
    data_dir = Path(data_dir or os.getenv("DATA_DIR", "/data"))
    username = admin_username if admin_username is not None else os.getenv("ADMIN_USERNAME", "admin")
    password = admin_password if admin_password is not None else os.getenv("ADMIN_PASSWORD")
    secret = session_secret if session_secret is not None else os.getenv("SESSION_SECRET")
    secure = cookie_secure if cookie_secure is not None else os.getenv("COOKIE_SECURE", "true").strip().lower() not in ("0", "false", "no")
    db = Database(data_dir)
    photo_slots = asyncio.Semaphore(2)

    @asynccontextmanager
    async def lifespan(application):
        if not username or len(username) > 80:
            raise RuntimeError("ADMIN_USERNAME non è valido.")
        if not secret or len(secret.encode("utf-8")) < 32:
            raise RuntimeError("SESSION_SECRET deve contenere almeno 32 byte.")
        shared_password = os.getenv("SHARED_ACCESS_PASSWORD")
        if not valid_bootstrap_password(shared_password) or len(shared_password.encode()) > 1024:
            raise RuntimeError("SHARED_ACCESS_PASSWORD deve avere almeno 12 caratteri, massimo 1024 byte e non essere un segnaposto.")
        if shared_password in (password, secret):
            raise RuntimeError("La password condivisa deve essere diversa dai segreti amministrativi.")
        db.initialize()
        with MUTATION_LOCK, db.transaction() as conn:
            from .shop_access import migrate_partners
            migrate_partners(conn, secret.encode())
            admin = Database.admin_row(conn)
            if admin is None:
                if not valid_bootstrap_password(password):
                    raise RuntimeError("ADMIN_PASSWORD deve essere impostata e contenere almeno 12 caratteri non segnaposto.")
                salt, digest = hash_password(password)
                Database.insert_admin(conn, username, salt, digest)
                admin_name = username
            else:
                _, shared_hash = hash_password(shared_password, admin["salt"])
                if secrets.compare_digest(shared_hash, admin["password_hash"]):
                    raise RuntimeError("La password condivisa deve essere diversa dalla password amministratore.")
                admin_name = admin["username"]
                if admin_name != username:
                    raise RuntimeError("ADMIN_USERNAME deve corrispondere all'amministratore già configurato.")
        application.state.access = DeviceAccess(db.db_dir, shared_password, secret)
        application.state.db = db
        application.state.auth = AuthManager(secret, admin_name, bool(secure), login_limit)
        yield
        application.state.auth.revoke_all()

    application = FastAPI(title="Mana Arena", version="1.0.0", lifespan=lifespan)
    application.state.db = db
    application.include_router(life_router)
    application.state.live_games = LiveGames()
    application.include_router(live_router)

    @application.middleware("http")
    async def require_device_access(request: Request, call_next):
        path = request.url.path
        public = (path in ("/healthz", "/life-worker.js") and request.method == "GET") or (
            path == "/api/access/login" and request.method == "POST"
        )
        if not public and not await run_in_threadpool(
            request.app.state.access.authorized, request.cookies.get(DEVICE_COOKIE)
        ):
            navigation = request.method == "GET" and (
                path in ("/", "/segnavita", "/profilo") or path.startswith("/profilo/")
                or request.headers.get("sec-fetch-mode") == "navigate"
            )
            if navigation and not path.startswith("/api/"):
                response = FileResponse(Path(__file__).with_name("access.html"), media_type="text/html", status_code=401)
                response.headers["X-Frame-Options"] = "DENY"
            else:
                response = JSONResponse({"detail": {"message": "Accesso a Mana Arena richiesto."}}, status_code=401)
        else:
            response = await call_next(request)
        if "no-store" not in response.headers.get("Cache-Control", ""):
            response.headers["Cache-Control"] = "private, no-store"
        response.headers.add_vary_header("Cookie")
        return response

    @application.post("/api/access/login")
    async def access_login(request: Request, response: Response):
        if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
            _detail(415, "Invia la password in formato JSON.")
        key = ("shared-access", request.client.host if request.client else "unknown")
        auth = request.app.state.auth
        if not auth.allowed(key):
            _detail(429, "Troppi tentativi. Riprova più tardi.")
        data = bytearray()
        async for chunk in request.stream():
            if len(data) + len(chunk) > 8192:
                _detail(413, "Richiesta troppo grande.")
            data.extend(chunk)
        try:
            body = json.loads(data)
        except (ValueError, RecursionError):
            _detail(422, "Richiesta non valida.")
        access = request.app.state.access
        if not isinstance(body, dict) or not access.accepts(body.get("password")):
            auth.failed(key)
            _detail(401, "Password non corretta.")
        auth.succeeded(key)
        token = await run_in_threadpool(access.register, request.headers.get("user-agent", ""))
        response.set_cookie(DEVICE_COOKIE, token, max_age=LIFETIME, httponly=True, secure=secure, samesite="lax", path="/")
        return {"ok": True}

    def admin_session(request: Request):
        auth: AuthManager = request.app.state.auth
        token = request.cookies.get(SESSION_COOKIE)
        payload = auth.verify_session(token)
        if not payload:
            _detail(401, "Accesso amministratore richiesto.")
        with db.transaction() as conn:
            exists = conn.execute("SELECT 1 FROM sessions WHERE nonce=? AND username=? AND expires_at>=strftime('%s','now')", (payload["nonce"], payload["sub"])).fetchone()
        if not exists:
            _detail(401, "Sessione amministratore scaduta o revocata.")
        return payload

    def admin_write(request: Request, session=Depends(admin_session)):
        token = request.headers.get(CSRF_HEADER)
        cookie = request.cookies.get(CSRF_COOKIE)
        if not token or not cookie or token != session["csrf"] or cookie != session["csrf"]:
            _detail(403, "Token di sicurezza CSRF mancante o non valido.")
        return session

    @application.get("/api/admin/devices")
    def devices(request: Request, session=Depends(admin_session)):
        return request.app.state.access.devices()

    @application.delete("/api/admin/devices/{device_id}")
    def revoke_device(device_id: str, request: Request, session=Depends(admin_write)):
        if not request.app.state.access.revoke(device_id):
            _detail(404, "Dispositivo non trovato.")
        return {"ok": True}

    def player_session(request: Request):
        import hashlib
        token = request.cookies.get('mana_player_session', '')
        digest = hashlib.sha256(token.encode()).hexdigest()
        with db.transaction() as conn:
            row = conn.execute("SELECT s.*,p.name FROM player_sessions s JOIN players p ON p.id=s.player_id WHERE s.token_hash=? AND s.expires_at>strftime('%s','now') AND p.active=1", (digest,)).fetchone()
        if not row: _detail(401, 'Accedi come giocatore.')
        return dict(row)

    def player_write(request: Request, session=Depends(player_session)):
        if not secrets.compare_digest(request.headers.get('X-Player-CSRF', ''), session['csrf']):
            _detail(403, 'Token di sicurezza non valido.')
        return session

    @application.post('/api/admin/players/{player_id}/credential')
    def player_credential(player_id: str, session=Depends(admin_write)):
        password = secrets.token_urlsafe(12)
        salt, digest = hash_password(password)
        with MUTATION_LOCK, db.transaction() as conn:
            if not conn.execute('SELECT 1 FROM players WHERE id=? AND active=1', (player_id,)).fetchone(): _detail(404, 'Giocatore non trovato.')
            conn.execute('INSERT OR REPLACE INTO player_credentials VALUES(?,?,?)', (player_id, salt, digest))
            conn.execute('DELETE FROM player_sessions WHERE player_id=?', (player_id,))
        return {'password': password}

    @application.post('/api/player/login')
    async def player_login(request: Request, response: Response):
        import hashlib, time
        body = await _json(request); pid = body.get('player_id')
        if not isinstance(pid, str) or not pid: _detail(422, 'Seleziona un giocatore.')
        token = secrets.token_urlsafe(32); csrf = secrets.token_urlsafe(24)
        with MUTATION_LOCK, db.transaction() as conn:
            row = conn.execute('SELECT id,name FROM players WHERE id=? AND active=1', (pid,)).fetchone()
            if not row: _detail(404, 'Giocatore non trovato.')
            conn.execute("DELETE FROM player_sessions WHERE expires_at < strftime('%s','now')")
            conn.execute('INSERT INTO player_sessions VALUES(?,?,?,?)', (hashlib.sha256(token.encode()).hexdigest(), pid, csrf, int(time.time())+30*86400))
        response.set_cookie('mana_player_session', token, httponly=True, secure=secure, samesite='lax', max_age=30*86400, path='/')
        return {'player_id':pid, 'name':row['name'], 'csrf_token':csrf}

    @application.get('/api/player/session')
    def player_session_status(session=Depends(player_session)):
        return {'player_id':session['player_id'], 'name':session['name'], 'csrf_token':session['csrf']}

    @application.post('/api/player/logout')
    def player_logout(response: Response, session=Depends(player_write)):
        with db.transaction() as conn: conn.execute('DELETE FROM player_sessions WHERE token_hash=?', (session['token_hash'],))
        response.delete_cookie('mana_player_session', path='/')
        return {'ok':True}

    from .shop import register_shop
    register_shop(application, db, player_write, admin_session, admin_write)
    register_results(application, db, player_session, player_write)
    register_pages(application, db)
    register_admin_auth(application, db, admin_session, admin_write)
    register_profiles(application, db, admin_session, admin_write, player_session, player_write, photo_slots)
    register_tournaments(application, db, admin_session, admin_write, allow_admin_result_override)
    register_maintenance(application, db, admin_session, admin_write)
    register_history(application, db, admin_session, admin_write)
    register_ranking(application, db, admin_session)
    register_public_tournaments(application, db, player_write)

    return application


app = create_app()
