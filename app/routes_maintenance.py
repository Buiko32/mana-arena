"""Maintenance routes."""
from __future__ import annotations

import json
import re
from fastapi import Depends, FastAPI, File, Request, UploadFile
from fastapi.responses import Response
from .backup import create_backup, restore_backup
from .db import MUTATION_LOCK
from .http_common import _detail, _json, SESSION_COOKIE, CSRF_COOKIE

MAX_RESTORE = 100 * 1024 * 1024


def register_maintenance(application: FastAPI, db, admin_session, admin_write):
    @application.get("/api/admin/reset-data/preview")
    def reset_data_preview(session=Depends(admin_session)):
        with db.transaction() as conn:
            return {"tournaments": conn.execute("SELECT COUNT(*) FROM tournaments").fetchone()[0],
                    "players": conn.execute("SELECT COUNT(*) FROM players").fetchone()[0],
                    "matches": conn.execute("SELECT COUNT(*) FROM matches").fetchone()[0],
                    "photos": conn.execute("SELECT COUNT(*) FROM players WHERE photo IS NOT NULL").fetchone()[0]}

    @application.post("/api/admin/reset-data")
    async def reset_data(request: Request, session=Depends(admin_write)):
        body = await _json(request)
        scope = body.get("scope")
        if scope not in ("results", "tournaments", "all") or body.get("confirmation") != "ELIMINA":
            _detail(422, "Scegli i dati e scrivi ELIMINA per confermare.")
        failures = []
        with MUTATION_LOCK:
            with db.transaction() as conn:
                photos = [row[0] for row in conn.execute("SELECT photo FROM players WHERE photo IS NOT NULL")] if scope == "all" else []
                if scope == "all" and db.photos_dir.exists():
                    # Include orphaned files owned by the app, but never arbitrary paths.
                    photos = sorted(set(photos) | {p.name for p in db.photos_dir.iterdir() if re.fullmatch(r"[a-f0-9]{32}\.jpg", p.name)})
                if scope in ("results", "all"):
                    conn.execute("DELETE FROM mana_bets")
                else:
                    conn.execute("DELETE FROM mana_bets WHERE tournament_id IS NOT NULL")
                if scope == "results":
                    conn.execute("DELETE FROM result_proposals")
                    conn.execute("DELETE FROM ffa_results")
                    conn.execute("DELETE FROM team_results")
                    conn.execute("DELETE FROM matches")
                    conn.execute("DELETE FROM withdrawals")
                    conn.execute("UPDATE entrants SET withdrawn=0")
                    conn.execute("DELETE FROM audit WHERE action IN ('match_result_recorded','friendly_result_recorded','team_friendly_result_recorded','ffa_friendly_result_recorded','match_rollback','tournament_completed','player_withdrew')")
                    conn.execute("UPDATE tournaments SET status='draft', archived_from=NULL, frozen_config_json=NULL, champion_id=NULL, warnings_json='[]', revision=revision+1, updated_at=CURRENT_TIMESTAMP")
                else:
                    conn.execute("DELETE FROM tournaments")
                    if scope == "all":
                        conn.execute("DELETE FROM result_proposals")
                        conn.execute("DELETE FROM ffa_results")
                        conn.execute("DELETE FROM team_results")
                        conn.execute("DELETE FROM players")
            for name in photos:
                if not re.fullmatch(r"[a-f0-9]{32}\.jpg", name):
                    failures.append(name); continue
                try:
                    (db.photos_dir / name).unlink(missing_ok=True)
                except OSError:
                    failures.append(name)
        return {"ok": True, "scope": scope, "photos_not_deleted": len(failures)}

    @application.get("/api/admin/backup")
    def backup(session=Depends(admin_session)):
        with MUTATION_LOCK:
            blob = create_backup(db)
        return Response(blob, media_type="application/zip", headers={"Content-Disposition": 'attachment; filename="mana-arena-backup.zip"', "Cache-Control": "no-store"})

    @application.post("/api/admin/restore")
    async def restore(request: Request, file: UploadFile = File(...), confirm: bool = False, session=Depends(admin_write)):
        if not confirm: _detail(422, "Conferma esplicitamente il ripristino con confirm=true.")
        blob = await file.read(MAX_RESTORE + 1); await file.close()
        if len(blob) > MAX_RESTORE: _detail(413, "Il backup non può superare 100 MiB.")
        with MUTATION_LOCK:
            try:
                def activate_restored_database():
                    db.initialize()
                    with db.transaction() as conn:
                        from .shop_access import migrate_partners
                        migrate_partners(conn, application.state.auth.secret)
                        conn.execute("DELETE FROM sessions")
                restored_photos = restore_backup(db, blob, after_install=activate_restored_database)
            except ValueError as exc:
                _detail(422, str(exc))
            except Exception:
                _detail(422, "Non è stato possibile ripristinare il backup.")
            request.app.state.auth.revoke_all()
        response = Response(content=json.dumps({"ok": True, "restored_photos": len(restored_photos)}), media_type="application/json")
        response.delete_cookie(SESSION_COOKIE, path="/"); response.delete_cookie(CSRF_COOKIE, path="/")
        return response
