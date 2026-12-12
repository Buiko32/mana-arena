"""Public tournaments routes."""
from __future__ import annotations

import hashlib
import json
from .round_reveals import reveal_state, round_fingerprint
from fastapi import Depends, FastAPI, Request
from . import engine
from .db import Database, MUTATION_LOCK
from .service import public_rounds
from .http_common import _detail, _row_tournament


def register_public_tournaments(application: FastAPI, db, player_write):

    @application.post('/api/player/tournaments/{tid}/reveal')
    def reveal_round(tid: str, session=Depends(player_write)):
        with MUTATION_LOCK, db.transaction() as conn:
            tournament = _row_tournament(conn, tid)
            if tournament['status'] not in ('active', 'completed'): _detail(409, 'Nessun turno disponibile.')
            matches = Database.get_matches(conn, tid)
            current, _ = reveal_state(conn, tid, matches, session['player_id'])
            if current is None: _detail(409, 'Nessun incontro disponibile.')
            match = next((m for m in matches if m['round']==current and session['player_id'] in (m.get('p1'),m.get('p2'))),None)
            fingerprint = round_fingerprint(matches, current)
            conn.execute('INSERT OR REPLACE INTO round_reveals VALUES(?,?,?,?)',(tid,session['player_id'],current,fingerprint))
            other = (match.get('p2') if match.get('p1')==session['player_id'] else match.get('p1')) if match else None
            person = conn.execute('SELECT * FROM players WHERE id=?',(other,)).fetchone() if other else None
            return {'round':current,'opponent':Database.public_player(person) if person else None,'bye':bool(match and match.get('bye')),'unpaired':match is None}

    @application.get("/api/public/tournaments")
    def public_tournaments(request: Request):
        with db.transaction() as conn:
            rows = conn.execute("SELECT * FROM tournaments WHERE status IN ('active','completed') ORDER BY created_at DESC,id").fetchall()
            token_hash = hashlib.sha256(request.cookies.get('mana_player_session', '').encode()).hexdigest()
            active = conn.execute("SELECT player_id FROM player_sessions WHERE token_hash=? AND expires_at>strftime('%s','now')", (token_hash,)).fetchone()
            result = []
            player_id = active['player_id'] if active else None
            for row in rows:
                matches = Database.get_matches(conn, row['id'])
                current, revealed = reveal_state(conn, row['id'], matches, player_id)
                personal = None
                if player_id and current is not None and row['status'] == 'active':
                    match = next((m for m in matches if m['round'] == current and player_id in (m.get('p1'), m.get('p2'))), None)
                    if match:
                        personal = {'round': current}
                        if revealed:
                            opponent = match.get('p2') if match.get('p1') == player_id else match.get('p1')
                            personal.update(
                                table=match.get('table'), opponent_id=opponent, bye=bool(match.get('bye')),
                                completed=bool(match.get('result') or match.get('void')),
                                match_id=match['id'],
                            )
                result.append({"id": row["id"], "config": json.loads(row["frozen_config_json"] or row["config_json"]),
                               "status": row["status"], "champion_id": None, "my_match": personal,
                               "reveal_locked": current is not None and not revealed, "reveal_available": current is not None})
            return result

    def public_detail(tid, request: Request):
        with db.transaction() as conn:
            tournament = _row_tournament(conn, tid)
            if tournament["status"] not in ("active", "completed"):
                _detail(404, "Torneo non trovato.")
            entrants = Database.get_entrants(conn, tid)
            matches = Database.get_matches(conn, tid)
            cfg = tournament["frozen_config"] or tournament["config"]
            token = request.cookies.get('mana_player_session', '')
            token_hash = hashlib.sha256(token.encode()).hexdigest()
            active = conn.execute("SELECT player_id FROM player_sessions WHERE token_hash=? AND expires_at>strftime('%s','now')", (token_hash,)).fetchone()
            current, revealed = reveal_state(conn, tid, matches, active['player_id'] if active else None)
            shown = matches if current is None else [m for m in matches if m['round'] < current or (revealed and m['round'] == current)]
            public_entrants = [{"id": p["id"], "name": p["name"], "photo_url": p["photo_url"], "avatar_hue": p["avatar_hue"], "avatar_color": p["avatar_color"], "seed": p["seed"], "withdrawn": p["withdrawn"]} for p in entrants]
            return {"id": tid, "config": cfg, "status": tournament["status"], "entrants": public_entrants,
                    "matches": shown, "rounds": public_rounds(shown), "current_round": current, "reveal_available": current is not None, "reveal_locked": current is not None and not revealed, "standings": engine.calculate_standings(cfg, entrants, shown),
                    "champion_id": tournament["champion_id"] if revealed else None, "warnings": tournament["warnings"] if revealed else []}

    @application.get("/api/public/tournaments/{tid}")
    def public_tournament(tid: str, request: Request):
        return public_detail(tid, request)

    @application.get("/api/public/tournaments/{tid}/standings")
    def public_standings(tid: str, request: Request):
        return public_detail(tid, request)["standings"]

    @application.get("/api/public/tournaments/{tid}/rounds")
    def public_tournament_rounds(tid: str, request: Request):
        return public_detail(tid, request)["rounds"]
