import json
from uuid import uuid4

from app.db import Database
from app.service import elo_changes, elo_snapshot
from app.summoner_achievements import achievement_state, award
from test_api import admin_headers, client, config, app_factory, player, start, tournament_with_players


def earned(client, pid):
    profile = client.get(f'/api/public/players/{pid}/statistics').json()
    return {item['id']: item for item in profile['achievements']['items']}


def test_match_achievements_use_only_postlaunch_results_and_opening_elo(client):
    headers = admin_headers(client)
    a, b, c, d, e = [player(client, headers, name)['id'] for name in ('Anna','Bruno','Carla','Dario','Elena')]
    with client.app.state.db.transaction() as conn:
        conn.execute("UPDATE summoner_achievement_launch SET starts_at='2026-01-01 00:00:00'")

        def duel(winner, at):
            rid = str(uuid4())
            conn.execute("""
                INSERT INTO result_proposals(id,proposer_id,opponent_id,winner_id,status,created_at)
                VALUES (?,?,?,?,'confirmed',?)
            """, (rid,a,b,winner,at))
            Database.audit(conn, None, 'friendly_result_recorded', {'match_id': rid})

        for i in range(10):
            duel(b, f'2025-11-{i+1:02d} 12:00:00')
        previous = elo_snapshot(conn, [a,b])
        assert previous[b]['rating'] - previous[a]['rating'] >= 150
        duel(a, '2026-01-02 12:00:00')
        elo_changes(conn, previous)
        state = achievement_state(conn,a)
        items = {item['id']:item for item in state['items']}
        assert items['underdog']['unlocked_at'] == '2026-01-02 12:00:00'
        assert items['revenge']['unlocked_at'] is None
        assert not items['revenge']['progress'][0]['done']
        assert state['options']['eyes']['gold']['available']
        duel(b, '2026-01-03 12:00:00')
        duel(a, '2026-01-04 12:00:00')
        conn.execute("INSERT INTO team_results(id,proposer_id,winning_team,status,created_at) VALUES ('team',?,'a','confirmed','2026-01-05 12:00:00')", (a,))
        conn.executemany("INSERT INTO team_result_players(result_id,player_id,team) VALUES ('team',?,?)", [(a,'a'),(b,'a'),(c,'b'),(d,'b')])
        Database.audit(conn, None, 'team_friendly_result_recorded', {'match_id':'team'})
        conn.execute("INSERT INTO ffa_results VALUES ('ffa',?,'2026-01-06 12:00:00')", (json.dumps([a,b,c,d,e]),))
        Database.audit(conn, None, 'ffa_friendly_result_recorded', {'match_id':'ffa'})
        elo_changes(conn, previous)
        elo_changes(conn, previous)
    items = earned(client, a)
    assert items['revenge']['unlocked_at'] == '2026-01-04 12:00:00'
    assert items['five_way']['unlocked_at'] == '2026-01-06 12:00:00'
    assert items['all_formats']['unlocked_at'] == '2026-01-06 12:00:00'
    assert all(step['done'] for step in items['all_formats']['progress'])
    assert earned(client, b)['five_way']['unlocked_at'] is None


def test_server_locks_rewards_when_open_wardrobe_is_off(client, monkeypatch):
    monkeypatch.setattr("app.live.OPEN_WARDROBE", False)
    admin = admin_headers(client)
    a, b = [player(client, admin, name) for name in ('Anna','Bruno')]
    login = client.post('/api/player/login', json={'player_id': a['id']}).json()
    token = {'X-Player-CSRF': login['csrf_token']}
    assert client.put('/api/player/summoner', json={'frame':'frost'}, headers=token).status_code == 200
    assert client.put('/api/player/summoner', json={'frame':'ember'}, headers=token).status_code == 403
    with client.app.state.db.transaction() as conn:
        conn.execute("UPDATE summoner_achievement_launch SET starts_at='2026-01-01 00:00:00'")

    def game(changes, final):
        return {'format':'duel','session_id':str(uuid4()),'started_at':'2026-11-19T12:00:00Z',
                'ended_at':'2026-11-19T12:02:00Z','starting_life':20,'winner':a['name'],
                'players':[{'name':p['name'],'members':[{'id':p['id'],'name':p['name']}],
                            'initial_life':20,'final_life':final if p is a else 20} for p in (a,b)],
                'changes':changes,'result_target':{'kind':'friendly','proposer_id':a['id']}}

    down = {'at':'2026-11-19T12:01:00Z','player':a['name'],'delta':-17,'life':3}
    undo = {**down,'at':'2026-11-19T12:01:01Z','delta':17,'life':20,'undo':True}
    assert client.post('/api/life/games', json=game([down,undo],20), headers=token).json()['result_status'] == 'confirmed'
    assert not earned(client,a['id'])['last_breath']['unlocked_at']
    saved = game([down],3)
    assert client.post('/api/life/games', json=saved, headers=token).json()['result_status'] == 'confirmed'
    assert client.post('/api/life/games', json=saved, headers=token).json()['duplicate']
    assert earned(client,a['id'])['last_breath']['event'] == 'Duello contro Bruno'
    assert client.put('/api/player/summoner', json={'frame':'ember'}, headers=token).status_code == 200
    assert client.get('/api/player/summoner').json()['options']['frame']['ember']['available']


def test_tournament_winner_unlocks_champion(client, monkeypatch):
    monkeypatch.setenv('START_SUMMONER_ACHIEVEMENTS', 'true')
    client.app.state.db.initialize()
    headers = admin_headers(client)
    tid, _ = tournament_with_players(client, headers, cfg=config('Coppa di Mana', structure='single_elim', rounds=None))
    assert start(client, tid, headers).status_code == 200
    response = client.get(f'/api/admin/tournaments/{tid}', headers=headers)
    assert response.status_code == 200, response.text
    match = response.json()['matches'][0]
    body = {'result':'p1_win','p1_games':1,'p2_games':0}
    assert client.put(f'/api/admin/tournaments/{tid}/matches/{match["id"]}/result', json=body, headers=headers).status_code == 200
    assert earned(client,match['p1'])['champion']['event'] == 'Coppa di Mana'
    assert not earned(client,match['p2'])['champion']['unlocked_at']


def test_migration_grants_only_equipped_options_once(tmp_path):
    db = Database(tmp_path)
    db.initialize()
    with db.transaction() as conn:
        conn.execute('DELETE FROM summoner_achievement_launch')
        conn.execute("INSERT INTO players(id,name) VALUES ('a','Ada')")
        conn.execute("INSERT INTO player_summoners(player_id,hair,frame) VALUES ('a','braided','ember')")
    db.initialize()
    with db.transaction() as conn:
        state = achievement_state(conn,'a')
        assert state['options']['hair']['braided']['available']
        assert state['options']['frame']['ember']['available']
        assert not next(item for item in state['items'] if item['id']=='last_breath')['unlocked_at']
        conn.execute("UPDATE player_summoners SET hair='curly' WHERE player_id='a'")
    db.initialize()
    with db.transaction() as conn:
        assert 'curly' not in achievement_state(conn,'a')['options']['hair']


def test_achievements_are_locked_until_activation_and_do_not_count_older_results(client, monkeypatch):
    headers = admin_headers(client)
    a, b = [player(client, headers, name)['id'] for name in ('Anna','Bruno')]
    login = client.post('/api/player/login', json={'player_id': a}).json()
    token = {'X-Player-CSRF': login['csrf_token']}
    db = client.app.state.db

    def duel(conn, winner):
        rid = str(uuid4())
        conn.execute("""
            INSERT INTO result_proposals(id,proposer_id,opponent_id,winner_id,status)
            VALUES (?,?,?,?,'confirmed')
        """, (rid,a,b,winner))
        Database.audit(conn, None, 'friendly_result_recorded', {'match_id': rid})

    with db.transaction() as conn:
        previous = elo_snapshot(conn, [a,b])
        duel(conn,b)
        award(conn, a, 'champion', conn.execute('SELECT CURRENT_TIMESTAMP').fetchone()[0], 'Torneo dimostrativo')
        changes = elo_changes(conn, previous)
        assert any(row['rating'] != 1500 for row in changes)
        assert conn.execute('SELECT COUNT(*) FROM summoner_achievements').fetchone()[0] == 0
    timeline = client.get(f'/api/public/players/{a}/statistics').json()['achievements']
    assert timeline['starts_at'] is None
    assert len(timeline['items']) == 6
    assert not any(item['unlocked_at'] for item in timeline['items'])
    assert client.put('/api/player/summoner', json={'frame':'void'}, headers=token).status_code == 200
    assert client.put('/api/player/summoner', json={'frame':'frost'}, headers=token).status_code == 200

    monkeypatch.setenv('START_SUMMONER_ACHIEVEMENTS', 'true')
    db.initialize()
    with db.transaction() as conn:
        launch = tuple(conn.execute('SELECT starts_at,audit_id FROM summoner_achievement_launch').fetchone())
        assert launch[0] and launch[1] > 0
        previous = elo_snapshot(conn, [a,b])
        duel(conn,a)
        elo_changes(conn, previous)
        state = achievement_state(conn,a)
        by_id = {item['id']:item for item in state['items']}
        assert not by_id['revenge']['unlocked_at']
        assert by_id['all_formats']['progress'][0]['done']
    db.initialize()
    with db.transaction() as conn:
        assert tuple(conn.execute('SELECT starts_at,audit_id FROM summoner_achievement_launch').fetchone()) == launch


def test_black_energy_available_at_start_and_persisted_across_views(client):
    pid = player(client, admin_headers(client), 'Anna')['id']
    login = client.post('/api/player/login', json={'player_id': pid}).json()
    token = {'X-Player-CSRF': login['csrf_token']}
    url = '/api/player/summoner'
    assert client.get(url).json()['options']['theme']['nero']['available']
    assert client.put(url, json={'theme': 'nero'}, headers=token).status_code == 200
    assert client.get(url).json()['summoner']['theme'] == 'nero'
    assert client.get(f'/api/public/players/{pid}/statistics').json()['summoner']['theme'] == 'nero'
    assert client.get('/api/public/live-markets').json()['summoners'][pid]['theme'] == 'nero'


def test_open_wardrobe_round_trip(client):
    pid = player(client, admin_headers(client), 'Anna')['id']
    login = client.post('/api/player/login', json={'player_id': pid}).json()
    token = {'X-Player-CSRF': login['csrf_token']}
    url = '/api/player/summoner'
    options = client.get(url).json()['options']
    assert {'forest', 'lunar', 'solar'} <= options['robe'].keys()
    for group, variants in options.items():
        for value, info in variants.items():
            assert info['available']
            assert client.put(url, json={group: value}, headers=token).status_code == 200
            assert client.get(url).json()['summoner'][group] == value
    assert client.put(url, json={'robe': 'invalid'}, headers=token).status_code == 422
