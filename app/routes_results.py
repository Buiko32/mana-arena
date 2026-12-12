"""Results routes."""
from __future__ import annotations

import json
import uuid
from fastapi import Depends, FastAPI, Request
from .tournament_results import record_tournament_winner
from .db import Database, MUTATION_LOCK
from .service import elo_snapshot, elo_changes
from .round_reveals import reveal_state
from .http_common import _detail, _json, _row_tournament


def register_results(application: FastAPI, db, player_session, player_write):
    @application.get('/api/player/results')
    def player_results(session=Depends(player_session)):
        with db.transaction() as conn:
            rows = conn.execute("SELECT r.*,a.name AS proposer_name,b.name AS opponent_name,w.name AS winner_name FROM result_proposals r JOIN players a ON a.id=r.proposer_id JOIN players b ON b.id=r.opponent_id JOIN players w ON w.id=r.winner_id WHERE (r.proposer_id=? OR r.opponent_id=?) AND (r.status='pending' OR r.id IN (SELECT id FROM result_proposals WHERE (proposer_id=? OR opponent_id=?) AND status='confirmed' ORDER BY created_at DESC LIMIT 100)) ORDER BY r.created_at DESC", (session['player_id'],session['player_id'],session['player_id'],session['player_id'])).fetchall()
            return [dict(row) for row in rows]

    @application.get('/api/player/team-results')
    def list_team_results(session=Depends(player_session)):
        with db.transaction() as conn:
            rows=conn.execute("SELECT r.* FROM team_results r JOIN team_result_players me ON me.result_id=r.id WHERE me.player_id=? AND r.status='pending' ORDER BY r.created_at DESC",(session['player_id'],)).fetchall()
            result=[]
            for row in rows:
                members=[dict(m) for m in conn.execute("SELECT m.player_id,m.team,m.confirmed,p.name,p.photo,p.avatar_hue,p.avatar_color FROM team_result_players m JOIN players p ON p.id=m.player_id WHERE m.result_id=? ORDER BY m.team,p.name",(row['id'],))]
                result.append({**dict(row),'players':members})
            return result

    @application.post('/api/player/team-results',status_code=201)
    async def create_team_result(request: Request, session=Depends(player_write)):
        body=await _json(request); a=body.get('team_a'); b=body.get('team_b'); winner=body.get('winner')
        if not isinstance(a,list) or not isinstance(b,list) or not 1 <= len(a) <= 3 or not 1 <= len(b) <= 3 or not all(isinstance(x,str) for x in a+b) or len(set(a+b))!=len(a+b) or session['player_id'] not in a or winner not in ('a','b'):
            _detail(422,'Scegli da 1 a 3 giocatori distinti per parte e indica chi ha vinto.')
        with MUTATION_LOCK, db.transaction() as conn:
            if any(not conn.execute('SELECT 1 FROM players WHERE id=? AND active=1',(pid,)).fetchone() for pid in a+b): _detail(422,'Seleziona giocatori attivi.')
            before = elo_snapshot(conn, a + b)
            rid=str(uuid.uuid4())
            conn.execute("INSERT INTO team_results(id,proposer_id,winning_team,status) VALUES(?,?,?,'confirmed')",(rid,session['player_id'],winner))
            conn.executemany('INSERT INTO team_result_players(result_id,player_id,team) VALUES(?,?,?)',[(rid,pid,team) for team,items in (('a',a),('b',b)) for pid in items])
            Database.audit(conn, None, 'team_friendly_result_recorded', {'match_id': rid})
            return {'id':rid, 'elo_changes':elo_changes(conn, before)}

    @application.post('/api/player/team-results/{result_id}/confirm')
    def confirm_team_result(result_id: str, session=Depends(player_write)):
        with MUTATION_LOCK, db.transaction() as conn:
            row=conn.execute('SELECT * FROM team_results WHERE id=?',(result_id,)).fetchone()
            if not row: _detail(404,'Proposta non trovata.')
            member=conn.execute("SELECT * FROM team_result_players WHERE result_id=? AND player_id=?",(result_id,session['player_id'])).fetchone()
            if not member or member['team']!='b': _detail(403,'Solo gli avversari possono confermare.')
            if row['status']!='pending' or member['confirmed']: _detail(409,'Proposta già gestita.')
            before = None
            if conn.execute("SELECT COUNT(*) FROM team_result_players WHERE result_id=? AND team='b' AND confirmed=0", (result_id,)).fetchone()[0] == 1:
                ids = [row['player_id'] for row in conn.execute('SELECT player_id FROM team_result_players WHERE result_id=?', (result_id,))]
                before = elo_snapshot(conn, ids)
            conn.execute('UPDATE team_result_players SET confirmed=1 WHERE result_id=? AND player_id=?',(result_id,session['player_id']))
            if not conn.execute("SELECT 1 FROM team_result_players WHERE result_id=? AND team='b' AND confirmed=0",(result_id,)).fetchone():
                conn.execute("UPDATE team_results SET status='confirmed' WHERE id=?",(result_id,))
                Database.audit(conn,None,'team_friendly_result_recorded',{'match_id':result_id})
                return {'ok':True, 'elo_changes':elo_changes(conn, before)}
        return {'ok':True}

    @application.post('/api/player/team-results/{result_id}/reject')
    def reject_team_result(result_id: str, session=Depends(player_write)):
        with MUTATION_LOCK, db.transaction() as conn:
            row=conn.execute('SELECT * FROM team_results WHERE id=?',(result_id,)).fetchone()
            if not row: _detail(404,'Proposta non trovata.')
            member=conn.execute('SELECT team FROM team_result_players WHERE result_id=? AND player_id=?',(result_id,session['player_id'])).fetchone()
            if not member or (member['team']!='b' and session['player_id']!=row['proposer_id']): _detail(403,'Operazione non consentita.')
            if row['status']!='pending': _detail(409,'Proposta già gestita.')
            conn.execute("UPDATE team_results SET status='rejected' WHERE id=?",(result_id,))
        return {'ok':True}

    @application.get('/api/player/matches')
    def player_matches(session=Depends(player_session)):
        with db.transaction() as conn:
            rows = conn.execute("SELECT id, frozen_config_json, config_json FROM tournaments WHERE status='active'").fetchall()
            result = []
            for row in rows:
                matches = Database.get_matches(conn, row['id'])
                current, revealed = reveal_state(conn, row['id'], matches, session['player_id'])
                for match in matches:
                    if match['round'] == current and session['player_id'] in (match.get('p1'), match.get('p2')) and not match.get('result') and not match.get('void') and not match.get('bye'):
                        result.append({**match, 'revealed': revealed, 'tournament': {'id': row['id'], 'config': json.loads(row['frozen_config_json'] or row['config_json'])}})
            return result

    @application.post('/api/player/results', status_code=201)
    async def register_player_result(request: Request, session=Depends(player_write)):
        body=await _json(request); player=session['player_id']; tid=body.get('tournament_id'); mid=body.get('match_id'); winner=body.get('winner_id')
        with MUTATION_LOCK, db.transaction() as conn:
            if tid:
                tournament=_row_tournament(conn,tid)
                if tournament['status']!='active': _detail(409,'Il torneo non è attivo.')
                matches = Database.get_matches(conn,tid)
                current, _ = reveal_state(conn,tid,matches,player)
                match=next((m for m in matches if m['id']==mid and m['round']==current),None)
                if not match or player not in (match.get('p1'),match.get('p2')) or match.get('bye') or match.get('result') or match.get('void'): _detail(409,'Incontro non disponibile.')
                opponent=match['p2'] if match['p1']==player else match['p1']
                if not opponent: _detail(409,'Incontro non disponibile.')
            else:
                opponent=body.get('opponent_id'); tid=None; mid=None
                if not opponent or opponent==player or not conn.execute('SELECT 1 FROM players WHERE id=? AND active=1',(opponent,)).fetchone(): _detail(422,'Seleziona un avversario valido.')
            if winner not in (player,opponent): _detail(422,'Seleziona il vincitore.')
            before = elo_snapshot(conn, (player, opponent))
            rid=str(uuid.uuid4())
            conn.execute("INSERT INTO result_proposals(id,proposer_id,opponent_id,tournament_id,match_id,winner_id,status) VALUES(?,?,?,?,?,?,'confirmed')",(rid,player,opponent,tid,mid,winner))
            if tid:
                conn.execute("UPDATE result_proposals SET status='invalidated' WHERE tournament_id=? AND match_id=? AND status='pending'", (tid, mid))
                record_tournament_winner(conn, tournament, matches, match, winner)
            else:
                Database.audit(conn, None, 'friendly_result_recorded', {'match_id': rid})
            return {'id':rid, 'elo_changes':elo_changes(conn, before)}

    @application.post('/api/player/results/{result_id}/confirm')
    def confirm_player_result(result_id: str, session=Depends(player_write)):
        with MUTATION_LOCK, db.transaction() as conn:
            proposal=conn.execute('SELECT * FROM result_proposals WHERE id=?',(result_id,)).fetchone()
            if not proposal: _detail(404,'Proposta non trovata.')
            if proposal['opponent_id']!=session['player_id']: _detail(403,'Solo l’avversario può confermare.')
            if proposal['status']!='pending': _detail(409,'Proposta già gestita.')
            before = elo_snapshot(conn, (proposal['proposer_id'], proposal['opponent_id']))
            if proposal['tournament_id']:
                tid=proposal['tournament_id']; tournament=_row_tournament(conn,tid)
                if tournament['status']!='active': _detail(409,'Il torneo non è attivo.')
                matches=Database.get_matches(conn,tid); match=next((m for m in matches if m['id']==proposal['match_id']),None)
                if not match or match.get('result') or match.get('void') or set((match.get('p1'),match.get('p2')))!=set((proposal['proposer_id'],proposal['opponent_id'])): _detail(409,'L’incontro non è più disponibile.')
                record_tournament_winner(conn, tournament, matches, match, proposal['winner_id'])
            if not proposal['tournament_id']:
                Database.audit(conn,None,'friendly_result_recorded',{'match_id':result_id})
            conn.execute("UPDATE result_proposals SET status='confirmed' WHERE id=?",(result_id,))
            return {'ok':True, 'elo_changes':elo_changes(conn, before)}

    @application.post('/api/player/results/{result_id}/reject')
    def reject_player_result(result_id: str, session=Depends(player_write)):
        with MUTATION_LOCK, db.transaction() as conn:
            row=conn.execute('SELECT * FROM result_proposals WHERE id=?',(result_id,)).fetchone()
            if not row: _detail(404,'Proposta non trovata.')
            if session['player_id'] not in (row['opponent_id'],row['proposer_id']): _detail(403,'Operazione non consentita.')
            if row['status']!='pending': _detail(409,'Proposta già gestita.')
            conn.execute("UPDATE result_proposals SET status='rejected' WHERE id=?",(result_id,))
        return {'ok':True}
