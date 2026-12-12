"""Profiles routes."""
from __future__ import annotations

import asyncio
import io
import re
import secrets
import uuid
from fastapi import Depends, FastAPI, File, Request, UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError
from .db import Database, MUTATION_LOCK
from .http_common import _detail, _json

MAX_PHOTO = 5 * 1024 * 1024
MAX_PHOTO_PIXELS = 20_000_000


def register_profiles(application: FastAPI, db, admin_session, admin_write, player_session, player_write, photo_slots):
    @application.get("/api/admin/players")
    def admin_players(session=Depends(admin_session)):
        with db.transaction() as conn:
            rows = conn.execute("SELECT * FROM players WHERE active=1 ORDER BY name COLLATE NOCASE,id").fetchall()
            return [Database.player(row) for row in rows]

    @application.post("/api/admin/players", status_code=201)
    async def create_player(request: Request, session=Depends(admin_write)):
        body = await _json(request); name = body.get("name")
        if not isinstance(name, str) or not name.strip() or len(name.strip()) > 80:
            _detail(422, "Il nome del giocatore è obbligatorio e deve contenere al massimo 80 caratteri.")
        pid = str(uuid.uuid4())
        with MUTATION_LOCK, db.transaction() as conn:
            used = {row[0] for row in conn.execute("SELECT avatar_hue FROM players WHERE active=1")}
            palette = [215, 0, 120, 40, 280, 175, 325, 75, 250, 20, 150, 300]
            hue = next((value for value in palette + list(range(360)) if value not in used), 215)
            conn.execute("INSERT INTO players(id,name,avatar_hue) VALUES(?,?,?)", (pid, name.strip(), hue))
            row = conn.execute("SELECT * FROM players WHERE id=?", (pid,)).fetchone()
        return Database.player(row)

    @application.patch("/api/admin/players/{player_id}")
    async def edit_player(player_id: str, request: Request, session=Depends(admin_write)):
        body = await _json(request)
        name = body.get("name")
        hue = body.get("avatar_hue")
        if not body or any(key not in ("name", "avatar_hue") for key in body):
            _detail(422, "Modifica non valida.")
        if "name" in body and (not isinstance(name, str) or not name.strip() or len(name.strip()) > 80):
            _detail(422, "Il nome del giocatore è obbligatorio e deve contenere al massimo 80 caratteri.")
        if "avatar_hue" in body and (type(hue) is not int or not 0 <= hue <= 360):
            _detail(422, "Il colore deve essere compreso tra 0 e 360.")
        with MUTATION_LOCK, db.transaction() as conn:
            row = conn.execute("SELECT * FROM players WHERE id=? AND active=1", (player_id,)).fetchone()
            if not row: _detail(404, "Giocatore non trovato.")
            conn.execute("UPDATE players SET name=?,avatar_hue=?,avatar_color=?,updated_at=CURRENT_TIMESTAMP WHERE id=?", (name.strip() if "name" in body else row["name"], hue if "avatar_hue" in body else row["avatar_hue"], None if "avatar_hue" in body else row["avatar_color"], player_id))
            row = conn.execute("SELECT * FROM players WHERE id=?", (player_id,)).fetchone()
        return Database.player(row)

    @application.delete("/api/admin/players/{player_id}")
    def delete_player(player_id: str, session=Depends(admin_write)):
        with MUTATION_LOCK, db.transaction() as conn:
            row = conn.execute("SELECT * FROM players WHERE id=? AND active=1", (player_id,)).fetchone()
            if not row: _detail(404, "Giocatore non trovato.")
            if conn.execute("SELECT 1 FROM entrants WHERE player_id=? LIMIT 1", (player_id,)).fetchone():
                _detail(409, "Il giocatore è già iscritto a uno o più tornei e non può essere eliminato.")
            old_photo = row["photo"]
            conn.execute("UPDATE players SET active=0,photo=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?", (player_id,))
        if old_photo:
            (db.photos_dir / old_photo).unlink(missing_ok=True)
        return {"ok": True}

    async def save_player_photo(player_id: str, file: UploadFile):
        raw = await file.read(MAX_PHOTO + 1)
        await file.close()
        if len(raw) > MAX_PHOTO:
            _detail(413, "La foto non può superare 5 MiB.")
        if not raw:
            _detail(422, "Seleziona una foto JPEG, PNG o WebP valida.")
        def encode_photo():
            try:
                image = Image.open(io.BytesIO(raw))
                if image.format not in ("JPEG", "PNG", "WEBP") or image.width * image.height > MAX_PHOTO_PIXELS or max(image.size) > 6000:
                    _detail(422, "La foto deve essere JPEG, PNG o WebP con dimensioni contenute.")
                image.load()
                image = ImageOps.exif_transpose(image).convert("RGB")
                output = io.BytesIO(); image.save(output, format="JPEG", quality=88, optimize=True)
                return output.getvalue()
            except (UnidentifiedImageError, OSError, ValueError):
                _detail(422, "Il file caricato non è un'immagine valida.")
        async with photo_slots:
            encoded = await asyncio.to_thread(encode_photo)
        new_name = secrets.token_hex(16) + ".jpg"
        db.photos_dir.mkdir(parents=True, exist_ok=True)
        new_path = db.photos_dir / new_name
        try:
            with MUTATION_LOCK:
                new_path.write_bytes(encoded)
                with db.transaction() as conn:
                    row = conn.execute("SELECT photo FROM players WHERE id=? AND active=1", (player_id,)).fetchone()
                    if not row: _detail(404, "Giocatore non trovato.")
                    old_name = row["photo"]
                    conn.execute("UPDATE players SET photo=?,updated_at=CURRENT_TIMESTAMP WHERE id=?", (new_name, player_id))
                if old_name and old_name != new_name:
                    (db.photos_dir / old_name).unlink(missing_ok=True)
        except Exception:
            new_path.unlink(missing_ok=True)
            raise
        return {"photo_url": f"/photos/{new_name}"}

    @application.post("/api/admin/players/{player_id}/photo")
    async def upload_photo(player_id: str, file: UploadFile = File(...), session=Depends(admin_write)):
        return await save_player_photo(player_id, file)

    @application.get('/api/player/profile')
    def get_player_profile(session=Depends(player_session)):
        with db.transaction() as conn:
            row = conn.execute('SELECT * FROM players WHERE id=? AND active=1', (session['player_id'],)).fetchone()
            if not row: _detail(404, 'Giocatore non trovato.')
            return Database.public_player(row)

    @application.patch('/api/player/profile')
    async def update_player_profile(request: Request, session=Depends(player_write)):
        body = await _json(request)
        color = body.get('avatar_color')
        if set(body) != {'avatar_color'} or not isinstance(color, str) or not re.fullmatch(r'#[0-9a-fA-F]{6}', color):
            _detail(422, 'Inserisci un colore esadecimale valido, ad esempio #FF8800.')
        with MUTATION_LOCK, db.transaction() as conn:
            conn.execute('UPDATE players SET avatar_color=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND active=1', (color.lower(), session['player_id']))
            row = conn.execute('SELECT * FROM players WHERE id=? AND active=1', (session['player_id'],)).fetchone()
            if not row: _detail(404, 'Giocatore non trovato.')
            return Database.public_player(row)

    @application.post('/api/player/profile/photo')
    async def update_player_photo(file: UploadFile = File(...), session=Depends(player_write)):
        return await save_player_photo(session['player_id'], file)

    @application.delete('/api/player/profile/photo')
    def delete_player_photo(session=Depends(player_write)):
        with MUTATION_LOCK:
            with db.transaction() as conn:
                row = conn.execute('SELECT photo FROM players WHERE id=? AND active=1', (session['player_id'],)).fetchone()
                if not row: _detail(404, 'Giocatore non trovato.')
                conn.execute('UPDATE players SET photo=NULL,updated_at=CURRENT_TIMESTAMP WHERE id=?', (session['player_id'],))
            if row['photo']:
                (db.photos_dir / row['photo']).unlink(missing_ok=True)
        return {'ok': True}
