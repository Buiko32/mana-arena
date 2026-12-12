"""History routes."""
from __future__ import annotations

import json
from fastapi import Depends, FastAPI, Request
from datetime import datetime, timezone, timedelta
from .history import month_matches
from .db import Database, MUTATION_LOCK
from .http_common import _detail, _json


def register_history(application: FastAPI, db, admin_session, admin_write):
    @application.get("/api/public/history")
    def public_history(start: datetime, end: datetime):
        if not start.tzinfo or not end.tzinfo or not timedelta(0) < end - start <= timedelta(days=32):
            _detail(422, "Intervallo del calendario non valido.")
        bounds = [v.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S") for v in (start, end)]
        with db.transaction() as conn:
            return month_matches(conn, *bounds)

    @application.get('/api/admin/friendlies')
    def admin_friendlies(start: datetime, end: datetime, session=Depends(admin_session)):
        with db.transaction() as conn:
            if start.tzinfo is None or end.tzinfo is None or end <= start or end - start > timedelta(days=32): _detail(422, 'Intervallo non valido.')
            bounds = tuple(d.astimezone(timezone.utc).strftime('%Y-%m-%d %H:%M:%S') for d in (start, end))
            names = {r['id']: r['name'] for r in conn.execute('SELECT id,name FROM players')}
            games = []
            for row in conn.execute("SELECT * FROM result_proposals WHERE tournament_id IS NULL AND status IN ('confirmed','pending') AND created_at>=? AND created_at<?", bounds):
                games.append({'id':row['id'], 'kind':'single', 'status':row['status'], 'at':row['created_at'].replace(' ','T')+'Z',
                    'sides':[[{'id':pid,'name':names.get(pid,'Giocatore')}] for pid in (row['proposer_id'],row['opponent_id'])],
                    'winner': 'a' if row['winner_id']==row['proposer_id'] else 'b'})
            for row in conn.execute("SELECT * FROM team_results WHERE status IN ('confirmed','pending') AND created_at>=? AND created_at<?", bounds):
                members = list(conn.execute('SELECT player_id,team FROM team_result_players WHERE result_id=? ORDER BY player_id',(row['id'],)))
                games.append({'id':row['id'], 'kind':'team', 'status':row['status'], 'at':row['created_at'].replace(' ','T')+'Z',
                    'sides':[[{'id':m['player_id'],'name':names.get(m['player_id'],'Giocatore')} for m in members if m['team']==side] for side in ('a','b')], 'winner':row['winning_team']})
            for row in conn.execute("SELECT * FROM ffa_results WHERE created_at>=? AND created_at<?", bounds):
                placements = json.loads(row['placements'])
                games.append({'id': row['id'], 'kind': 'ffa', 'status': 'confirmed', 'at': row['created_at'].replace(' ', 'T') + 'Z',
                              'sides': [[{'id': pid, 'name': names.get(pid, 'Giocatore')}] for pid in placements], 'winner': 'a'})
            return sorted(games, key=lambda g:(g['at'],g['id']), reverse=True)

    @application.patch('/api/admin/friendlies/{kind}/{result_id}')
    async def admin_edit_friendly(kind: str, result_id: str, request: Request, session=Depends(admin_write)):
        body = await _json(request)
        try:
            stamp = datetime.fromisoformat(body['at'].replace('Z','+00:00'))
            if stamp.tzinfo is None:
                raise ValueError()
            stamp = stamp.astimezone(timezone.utc).strftime('%Y-%m-%d %H:%M:%S')
        except (KeyError, ValueError, TypeError, AttributeError, OverflowError):
            _detail(422, 'Data e ora non valide.')
        if kind not in ('single','team','ffa'):
            _detail(404, 'Amichevole non trovata.')
        with MUTATION_LOCK, db.transaction() as conn:
            if kind == 'single':
                row = conn.execute("SELECT * FROM result_proposals WHERE id=? AND tournament_id IS NULL AND status='confirmed'",(result_id,)).fetchone()
                if not row: _detail(404, 'Amichevole non trovata.')
                winner = body.get('winner_id')
                if winner not in (row['proposer_id'],row['opponent_id']): _detail(422, 'Vincitore non valido.')
                conn.execute('UPDATE result_proposals SET created_at=?,winner_id=? WHERE id=?',(stamp,winner,result_id))
            elif kind == 'ffa':
                row = conn.execute("SELECT placements FROM ffa_results WHERE id=?", (result_id,)).fetchone()
                if not row: _detail(404, 'Amichevole non trovata.')
                placements = body.get('placements')
                if not isinstance(placements, list) or not all(isinstance(pid, str) for pid in placements) or sorted(placements) != sorted(json.loads(row['placements'])):
                    _detail(422, 'Piazzamenti non validi.')
                conn.execute("UPDATE ffa_results SET created_at=?,placements=? WHERE id=?", (stamp, json.dumps(placements), result_id))
            else:
                row = conn.execute("SELECT * FROM team_results WHERE id=? AND status='confirmed'",(result_id,)).fetchone()
                if not row: _detail(404, 'Amichevole non trovata.')
                winner = body.get('winner')
                if winner not in ('a','b'): _detail(422, 'Squadra vincitrice non valida.')
                conn.execute('UPDATE team_results SET created_at=?,winning_team=? WHERE id=?',(stamp,winner,result_id))
            Database.audit(conn,None,'friendly_admin_updated',{'match_id':result_id,'kind':kind})
        return {'ok':True}

    @application.delete('/api/admin/friendlies/{kind}/{result_id}')
    def admin_delete_friendly(kind: str, result_id: str, session=Depends(admin_write)):
        if kind not in ('single','team','ffa'): _detail(404, 'Amichevole non trovata.')
        with MUTATION_LOCK, db.transaction() as conn:
            if kind == 'single':
                deleted = conn.execute("DELETE FROM result_proposals WHERE id=? AND tournament_id IS NULL AND status IN ('confirmed','pending')",(result_id,)).rowcount
            elif kind == 'ffa':
                deleted = conn.execute("DELETE FROM ffa_results WHERE id=?", (result_id,)).rowcount
            else:
                deleted = conn.execute("DELETE FROM team_results WHERE id=? AND status IN ('confirmed','pending')",(result_id,)).rowcount
            if not deleted: _detail(404, 'Amichevole non trovata.')
            Database.audit(conn,None,'friendly_admin_deleted',{'match_id':result_id,'kind':kind})
        return {'ok':True}
