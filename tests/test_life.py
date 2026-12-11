import json
import sqlite3
import pytest
from fastapi import HTTPException
from test_support import TestClient
from app.life import Game, _save, _validate
from test_api import app_factory


def test_life_record_retry_validation_and_statistics(tmp_path, monkeypatch):
    monkeypatch.setenv("LIFE_STATS_DIR", str(tmp_path))
    raw = {
        "format": "duel", "session_id": "a7dd37e6-ecf7-4a70-bbae-cc42c28d491c",
        "started_at": "2026-11-19T12:00:00Z", "ended_at": "2026-11-19T12:02:00Z",
        "starting_life": 20,
        "players": [{"name": "Anna", "members": [{"id": "p1", "name": "Anna"}], "initial_life": 20, "final_life": 18}, {"name": "Luca", "members": [{"id": None, "name": "Luca"}], "initial_life": 30, "final_life": 30}],
        "changes": [{"at": "2026-11-19T12:01:00Z", "player": "Anna", "delta": -2, "life": 18}],
        "winner": "Luca",
    }
    game = Game.model_validate(raw)
    _validate(game)
    assert _save(game) is False
    assert _save(game) is True
    with sqlite3.connect(tmp_path / 'life-stats.sqlite3') as conn:
        payload = json.loads(conn.execute('SELECT payload FROM games').fetchone()[0])
        assert conn.execute('SELECT count(*) FROM games').fetchone()[0] == 1
    assert payload['statistics']['Anna']['lost'] == 2
    assert payload['players'][0]['members'][0]['id'] == 'p1'
    assert payload['changes'][0]['life'] == 18
    raw['winner'] = 'Anna'
    with pytest.raises(HTTPException) as exc:
        _save(Game.model_validate(raw))
    assert exc.value.status_code == 409
    raw['players'][0]['final_life'] = 19
    with pytest.raises(ValueError):
        _validate(Game.model_validate(raw))


def test_life_game_creates_one_proposal_even_after_deletion(app_factory):
    from test_api import admin_headers, tournament_with_players
    app=app_factory()
    with TestClient(app) as admin, TestClient(app) as player, TestClient(app) as opponent:
        headers=admin_headers(admin)
        _, people=tournament_with_players(admin,headers)
        login=player.post('/api/player/login',json={'player_id':people[0]['id']}).json()
        token={'X-Player-CSRF':login['csrf_token']}
        raw={'format':'duel','session_id':'7a86cbf9-4367-4104-bb28-91fa765a5bd6',
             'started_at':'2026-11-19T12:00:00Z','ended_at':'2026-11-19T12:02:00Z','starting_life':20,
             'players':[{'name':p['name'],'members':[{'id':p['id'],'name':p['name']}],'initial_life':20,'final_life':20} for p in people],
             'changes':[],'winner':people[1]['name'],
             'result_target':{'kind':'friendly','proposer_id':people[0]['id']}}
        assert player.post('/api/life/games',json=raw).json()['result_status']=='unauthorized'
        response=player.post('/api/life/games',json=raw,headers=token).json()
        assert response['duplicate'] and response['result_status']=='confirmed'
        changes = {row['id']: row for row in response['elo_changes']}
        assert changes[people[1]['id']]['rating'] == 1520
        assert changes[people[0]['id']]['rating'] == 1480
        retry = player.post('/api/life/games',json=raw,headers=token).json()
        assert retry['result_id'] == response['result_id']
        assert 'elo_changes' not in retry
        login=opponent.post('/api/player/login',json={'player_id':people[1]['id']}).json()
        assert opponent.post('/api/player/results/'+response['result_id']+'/confirm',headers={'X-Player-CSRF':login['csrf_token']}).status_code==409
        from app.history import month_matches
        with app.state.db.transaction() as conn:
            history=month_matches(conn,'2026-11-19 00:00:00','2026-11-20 00:00:00')
            assert history[0]['at']=='2026-11-19T12:02:00Z'
            assert history[0]['elo_deltas'] == [[-20], [20]]
        assert next(p for p in admin.get('/api/public/ranking').json() if p['id']==people[1]['id'])['wins']==1
        assert admin.delete('/api/admin/friendlies/single/'+response['result_id'],headers=headers).status_code==200
        assert player.post('/api/life/games',json=raw,headers=token).json()['result_status']=='unavailable'
        with app.state.db.transaction() as conn:
            assert conn.execute('SELECT count(*) FROM result_proposals').fetchone()[0]==0


def test_life_team_registers_immediately(app_factory):
    from test_api import admin_headers, tournament_with_players
    app=app_factory()
    with TestClient(app) as admin, TestClient(app) as player:
        headers=admin_headers(admin)
        _, people=tournament_with_players(admin,headers)
        extra=admin.post('/api/admin/players',json={'name':'Terzo'},headers=headers).json()
        token={'X-Player-CSRF':player.post('/api/player/login',json={'player_id':people[0]['id']}).json()['csrf_token']}
        sides=[[people[0],extra],[people[1]]]
        body={'format':'team','session_id':'6507b73e-bd49-4ad5-b4c6-b03508816732',
              'started_at':'2026-11-19T12:00:00Z','ended_at':'2026-11-19T12:02:00Z','starting_life':20,
              'players':[{'name':f'Squadra {i}','members':[{'id':p['id'],'name':p['name']} for p in side],'initial_life':20,'final_life':20} for i,side in enumerate(sides)],
              'changes':[],'winner':'Squadra 1','result_target':{'kind':'friendly','proposer_id':people[0]['id']}}
        result=player.post('/api/life/games',json=body,headers=token).json()
        assert result['result_status']=='confirmed'
        assert player.get('/api/player/team-results').json()==[]


def test_life_win_at_weekly_threshold_awards_fifteen_fragments_once(app_factory, monkeypatch):
    from datetime import datetime
    from uuid import uuid4

    from app.weekly_missions import HIGH_LIFE_POOL_START, WeeklyMissions, assigned_missions

    week = HIGH_LIFE_POOL_START
    day = week.isoformat()
    now = datetime.fromisoformat(day + 'T13:00:00+00:00')
    player_id, mission = next(
        (pid, mission) for pid in map(str, range(100))
        for mission in assigned_missions(pid, week) if mission.key == 'win_high_life'
    )
    threshold = mission.minimum_life
    current = WeeklyMissions.current
    monkeypatch.setattr(WeeklyMissions, 'current', lambda self, pid: current(self, pid, now=now))
    app = app_factory()
    people = [(player_id, 'Anna'), ('opponent', 'Luca')]
    with TestClient(app) as client:
        with app.state.db.transaction() as conn:
            conn.executemany("INSERT INTO players (id, name, created_at) VALUES (?, ?, '2026-12-01 00:00:00')", people)
            conn.execute("""
                INSERT INTO result_proposals (id, proposer_id, opponent_id, winner_id, status, created_at)
                VALUES ('manual', ?, 'opponent', ?, 'confirmed', ?)
            """, (player_id, player_id, f'{day} 10:00:00'))
        csrf = client.post('/api/player/login', json={'player_id': 'opponent'}).json()['csrf_token']
        headers = {'X-Player-CSRF': csrf}

        def progress():
            stats = client.get(f'/api/public/players/{player_id}/statistics').json()
            return next(m for m in stats['weekly_missions'] if m['key'] == 'win_high_life')

        assert not progress()['completed']
        for hour, final_life in ((11, threshold - 1), (12, threshold)):
            body = {
                'format': 'duel', 'session_id': str(uuid4()), 'starting_life': 20,
                'started_at': f'{day}T{hour}:00:00Z', 'ended_at': f'{day}T{hour}:02:00Z',
                'players': [
                    {'name': name, 'members': [{'id': pid, 'name': name}],
                     'initial_life': 20, 'final_life': life}
                    for (pid, name), life in zip(people, (final_life, 0))
                ],
                'changes': [
                    {'at': f'{day}T{hour}:01:00Z', 'player': 'Anna', 'delta': final_life - 20, 'life': final_life},
                    {'at': f'{day}T{hour}:01:30Z', 'player': 'Luca', 'delta': -20, 'life': 0},
                ],
                'winner': 'Anna', 'result_target': {'kind': 'friendly', 'proposer_id': 'opponent'},
            }
            response = client.post('/api/life/games', json=body, headers=headers).json()
            assert response['result_status'] == 'confirmed'
            assert progress()['completed'] == (final_life == threshold)
        winner = next(row for row in response['elo_changes'] if row['id'] == player_id)
        assert winner['mission_fragments_delta'] == 15
        retry = client.post('/api/life/games', json=body, headers=headers).json()
        assert retry['result_id'] == response['result_id']
        assert 'elo_changes' not in retry


def test_life_unavailable_tournament_keeps_archive(app_factory):
    from test_api import admin_headers, tournament_with_players
    app=app_factory()
    with TestClient(app) as admin, TestClient(app) as player:
        headers=admin_headers(admin)
        tid, people=tournament_with_players(admin,headers)
        token={'X-Player-CSRF':player.post('/api/player/login',json={'player_id':people[0]['id']}).json()['csrf_token']}
        raw={'format':'duel','session_id':'355129bd-b617-43c0-91d3-e1713628df9d',
             'started_at':'2026-11-19T12:00:00Z','ended_at':'2026-11-19T12:02:00Z','starting_life':20,
             'players':[{'name':p['name'],'members':[{'id':p['id'],'name':p['name']}],'initial_life':20,'final_life':20} for p in people],
             'changes':[],'winner':people[0]['name'],
             'result_target':{'kind':'tournament','proposer_id':people[0]['id'],'tournament_id':tid,'match_id':'missing'}}
        result=player.post('/api/life/games',json=raw,headers=token).json()
        assert result['saved'] and result['result_status']=='unavailable'
        with app.state.db.transaction() as conn:
            assert conn.execute('SELECT count(*) FROM result_proposals').fetchone()[0]==0


def test_life_concurrent_retries_make_only_one_proposal(app_factory):
    from concurrent.futures import ThreadPoolExecutor
    from test_api import admin_headers, tournament_with_players
    app=app_factory()
    with TestClient(app) as admin, TestClient(app) as player:
        headers=admin_headers(admin); _,people=tournament_with_players(admin,headers)
        token={'X-Player-CSRF':player.post('/api/player/login',json={'player_id':people[0]['id']}).json()['csrf_token']}
        raw={'format':'duel','session_id':'a7ff46c2-80b1-49e9-8b7c-f8da27c47b41','started_at':'2026-11-18T12:00:00Z','ended_at':'2026-11-18T12:02:00Z','starting_life':20,
             'players':[{'name':p['name'],'members':[{'id':p['id'],'name':p['name']}],'initial_life':20,'final_life':20} for p in people],
             'changes':[],'winner':people[0]['name'],'result_target':{'kind':'friendly','proposer_id':people[0]['id']}}
        with ThreadPoolExecutor(max_workers=4) as pool:
            responses=list(pool.map(lambda _:player.post('/api/life/games',json=raw,headers=token),range(4)))
        assert all(r.status_code==200 for r in responses)
        assert len({r.json()['result_id'] for r in responses})==1
        with app.state.db.transaction() as conn:
            assert conn.execute('SELECT count(*) FROM result_proposals').fetchone()[0]==1


@pytest.mark.parametrize(('error','expected'), [
    (PermissionError(13, 'denied'), 'permessi'),
    (OSError(30, 'read only'), 'sola lettura'),
    (OSError(28, 'full'), 'spazio'),
    (FileNotFoundError(2, 'missing'), 'percorso'),
    (sqlite3.OperationalError('database is locked'), 'occupato'),
    (sqlite3.OperationalError('unable to open database file'), 'percorso'),
])
def test_life_storage_errors_offer_specific_recovery(error, expected):
    from app.life import _storage_error_message
    assert expected in _storage_error_message(error).lower()


def test_life_http_storage_error_logs_path_without_payload(app_factory, monkeypatch, caplog):
    from importlib import import_module
    life_module=import_module("app.life")
    app=app_factory()
    def deny(*args):
        raise PermissionError(13, 'denied')
    monkeypatch.setattr(life_module, '_save', deny)
    body={'format':'duel','session_id':'7a86cbf9-4367-4104-bb28-91fa765a5bd6',
          'started_at':'2026-11-19T12:00:00Z','ended_at':'2026-11-19T12:02:00Z','starting_life':20,
          'players':[{'name':n,'members':[{'name':n}],'initial_life':20,'final_life':20} for n in ['PrivateName','Other']],
          'changes':[],'winner':'Other'}
    with TestClient(app) as client:
        response=client.post('/api/life/games',json=body)
    assert response.status_code==503 and 'permessi' in response.json()['detail'].lower()
    assert 'life-stats.sqlite3' in caplog.text and 'errno=13' in caplog.text
    assert 'PrivateName' not in caplog.text

@pytest.mark.parametrize("count", [3, 4, 5])
def test_ranked_free_for_all_sync_history_and_removal(app_factory, count):
    from test_api import admin_headers
    from uuid import uuid4

    app = app_factory()
    with TestClient(app) as admin, TestClient(app) as player:
        headers = admin_headers(admin)
        people = [admin.post('/api/admin/players', json={'name': f'Giocatore {i}'}, headers=headers).json()
                  for i in range(count)]
        login = player.post('/api/player/login', json={'player_id': people[0]['id']}).json()
        token = {'X-Player-CSRF': login['csrf_token']}
        names = [p['name'] for p in people]
        raw = {
            'format': 'ffa', 'session_id': str(uuid4()), 'started_at': '2026-11-25T12:00:00Z',
            'ended_at': '2026-11-25T12:02:00Z', 'starting_life': 20, 'changes': [],
            'players': [{'name': p['name'], 'members': [{'id': p['id'], 'name': p['name']}],
                         'initial_life': 20, 'final_life': 20} for p in people],
            'winner': names[-1], 'placements': names[::-1],
            'result_target': {'kind': 'friendly', 'proposer_id': people[0]['id']},
        }
        bad = {**raw, 'placements': [names[-1]] * count}
        assert player.post('/api/life/games', json=bad, headers=token).status_code == 422
        result = player.post('/api/life/games', json=raw, headers=token).json()
        assert result['result_status'] == 'confirmed'
        assert len(result['elo_changes']) == count
        assert [row['id'] for row in result['elo_changes']] == [person['id'] for person in people[::-1]]
        assert [row['match_position'] for row in result['elo_changes']] == list(range(1, count + 1))
        assert [row['mana_fragments_delta'] for row in result['elo_changes']] == [count + 2, *range(count - 1, 0, -1)]
        retry = player.post('/api/life/games', json=raw, headers=token).json()
        assert retry['result_id'] == result['result_id'] and retry['duplicate']
        history = player.get('/api/public/history', params={
            'start': '2026-11-25T00:00:00Z', 'end': '2026-11-26T00:00:00Z',
        }).json()
        assert history[0]['sides'] == [[name] for name in names[::-1]]
        assert history[0]['elo_deltas'][0] == [20]
        path = '/api/admin/friendlies/ffa/' + result['result_id']
        assert admin.patch(path, json={
            'at': raw['ended_at'], 'placements': [p['id'] for p in people],
        }, headers=headers).status_code == 200
        assert admin.delete(path, headers=headers).status_code == 200
        assert player.post('/api/life/games', json=raw, headers=token).json()['result_status'] == 'unavailable'
