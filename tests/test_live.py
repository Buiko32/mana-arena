from test_api import app_factory, client, admin_headers, tournament_with_players


def test_live_scores_and_device_ownership(client, monkeypatch):
    from fastapi.testclient import TestClient

    assert client.get("/api/public/live").json() == []
    headers = {"X-Mana-Live": "1"}
    path = "/api/life/live/34c10f2f-ee91-4bc4-a5b1-67f30e2fbec2"
    _, players = tournament_with_players(client, admin_headers(client))
    sides = [{"members": [{"id": player["id"], "name": player["name"]}],
              "initial": 20, "life": 20} for player in players]
    game = {"format": "duel", "kind": "friendly", "sides": sides}
    assert client.put(path, json=game).status_code == 403
    assert client.put(path, json=game, headers=headers).status_code == 204
    live = client.get("/api/public/live").json()
    assert live[0]["prediction"] == [50, 50]
    sides[0]["life"] = 5
    assert client.put(path, json=game, headers=headers).status_code == 204
    live = client.get("/api/public/live").json()[0]
    assert live["sides"][0]["life"] == 5
    assert 0 < live["prediction"][0] < 50
    assert sum(live["prediction"]) == 100
    other = TestClient(client.app)
    try:
        other.post("/api/access/login", json={"password": "Shared-access-passphrase-42"})
        assert other.delete(path, headers=headers).status_code == 404
    finally:
        other.close()
    assert client.delete(path, headers=headers).status_code == 204
    assert client.get("/api/public/live").json() == []


    from app import live as live_module

    assert client.put(path, json=game, headers=headers).status_code == 204
    expired = live_module.monotonic() + live_module.LIVE_TIMEOUT + 1
    monkeypatch.setattr(live_module, "monotonic", lambda: expired)
    assert client.get("/api/public/live").json() == []


def test_scheduled_bet_survives_live_transition_and_settles(client):
    from test_api import start

    headers = admin_headers(client)
    tid, people = tournament_with_players(client, headers, count=4)
    assert start(client, tid, headers).status_code == 200
    assert client.post(f"/api/admin/tournaments/{tid}/rounds/next", json={}, headers=headers).status_code == 200
    market = client.get("/api/public/live-markets").json()["scheduled"][0]
    assert market["tournament_name"] and market["round"] == 1
    first, second = market["players"]
    spectator = next(person["id"] for person in people if person["id"] not in market["players"])
    with client.app.state.db.transaction() as conn:
        conn.executemany("""
            INSERT INTO result_proposals(id,proposer_id,opponent_id,winner_id,status,created_at)
            VALUES (?, ?, ?, ?, 'confirmed', '2026-11-25 12:00:00')
        """, [(f"fund-{i}", spectator, second, spectator) for i in range(3)])

    def sign_in(player_id):
        response = client.post("/api/player/login", json={"player_id": player_id})
        assert response.status_code == 200, response.text
        return {"X-Player-CSRF": response.json()["csrf_token"]}

    participant_headers = sign_in(first)
    markets = client.get("/api/public/live-markets").json()
    market = next(row for row in markets["scheduled"] if row["id"] == market["id"])
    payload = {"market": market["id"], "selection": first, "amount": 5, "multiplier": market["quotes"][0]}
    assert market["participant"]
    assert client.post("/api/player/live-bets", json=payload, headers=participant_headers).status_code == 403
    spectator_headers = sign_in(spectator)
    initial = client.get("/api/public/live-markets").json()["viewer"]["balance"]
    assert initial >= 5
    assert client.post("/api/player/live-bets", json={**payload, "amount": (initial // 5 + 1) * 5}, headers=spectator_headers).status_code == 409
    assert client.post("/api/player/live-bets", json={**payload, "amount": 6}, headers=spectator_headers).status_code == 422
    assert client.post("/api/player/live-bets", json={**payload, "multiplier": 105}, headers=spectator_headers).status_code == 409
    wager = client.post("/api/player/live-bets", json=payload, headers=spectator_headers)
    assert wager.status_code == 201, wager.text
    assert client.post("/api/player/live-bets", json=payload, headers=spectator_headers).status_code == 409
    with client.app.state.db.transaction() as conn:
        conn.executemany("""
            INSERT INTO mana_bets(market,match_id,p1,p2,bettor,selection,amount,multiplier,status,created_at)
            VALUES (?,?,?,?,?,?,5,175,'refunded',1)
        """, [(f"live:past-{i}", f"past-{i}", first, second, spectator, first) for i in range(21)])
    tickets = client.get("/api/public/live-markets").json()["tickets"]
    pending = next(ticket for ticket in tickets if ticket["market"] == market["id"])
    assert pending["status"] == "pending"
    assert pending["opponent_name"] == next(person["name"] for person in people if person["id"] == second)
    assert pending["tournament_name"] and pending["created_at"] > 0
    assert sum(ticket["status"] == "refunded" for ticket in tickets) == 20
    with client.app.state.db.transaction() as conn:
        conn.execute("DELETE FROM mana_bets WHERE bettor=? AND market LIKE 'live:past-%'", (spectator,))
    live_id = "5c2ae3b4-cc34-4a81-ac86-0dbc9e209bbd"
    match_id = market["id"].split(":")[-1]
    sign_in(first)
    sides = [{"members": [{"id": pid, "name": next(p["name"] for p in people if p["id"] == pid)}],
              "initial": 20, "life": life} for pid, life in [(second, 20), (first, 7)]]
    game = {"format": "duel", "kind": "tournament", "tournament_id": tid, "match_id": match_id, "sides": sides}
    live_path = f"/api/life/live/{live_id}"
    assert client.put(live_path, json=game, headers={"X-Mana-Live": "1"}).status_code == 204
    live_game = client.get("/api/public/live").json()[0]
    assert live_game["tournament_name"] == market["tournament_name"]
    assert live_game["round"] == market["round"]
    support_path = live_path + "/support"
    support_headers = {"X-Mana-Live": "1"}
    assert client.get(support_path).status_code == 403
    before = client.get(support_path, headers=support_headers)
    assert before.status_code == 200 and before.json()["events"] == []
    assert before.headers["Cache-Control"] == "private, no-store"
    from fastapi.testclient import TestClient
    other = TestClient(client.app)
    try:
        other.post("/api/access/login", json={"password": "Shared-access-passphrase-42"})
        assert other.get(support_path, headers=support_headers).status_code == 404
    finally:
        other.close()
    sign_in(spectator)
    live = client.get("/api/public/live-markets").json()
    assert live["viewer"]["balance"] == initial - 5
    assert live["active"][live_id]["id"] == market["id"]
    assert live["active"][live_id]["totals"] == [5, 0]
    community = live["active"][live_id]
    assert community["counts"] == [1, 0]
    assert community["recent"][0]["selection"] == first
    assert community["recent"][0]["amount"] == 5
    assert community["recent"][0]["name"] == next(p["name"] for p in people if p["id"] == spectator)
    assert live["viewer"]["id"] == spectator
    custom = {"name": "Arcanis", "archetype": "custom", "theme": "verde", "frame": "frost",
              "hair": "braided", "eyes": "cyan", "robe": "crimson", "scarf": "violet"}
    assert client.put("/api/player/summoner", json=custom).status_code == 403
    assert client.put("/api/player/summoner", json={**custom, "theme": "invalid"}, headers=sign_in(spectator)).status_code == 422
    assert client.put("/api/player/summoner", json={**custom, "hair": "../bad"}, headers=sign_in(spectator)).status_code == 422
    assert client.put("/api/player/summoner", json={**custom, "frame": "../bad"}, headers=sign_in(spectator)).status_code == 422
    assert client.put("/api/player/summoner", json=custom, headers=sign_in(spectator)).status_code == 200
    own_profile = client.get("/api/player/summoner")
    assert own_profile.status_code == 200
    assert own_profile.json()["viewer"]["id"] == spectator
    canonical = {**custom, "name": own_profile.json()["viewer"]["name"]}
    assert own_profile.json()["summoner"] == canonical
    with client.app.state.db.transaction() as conn:
        conn.execute("UPDATE player_summoners SET name='Vecchio evocatore' WHERE player_id=?", (spectator,))
    assert client.get("/api/player/summoner").json()["summoner"] == canonical
    assert client.get(f"/api/public/players/{spectator}/statistics").json()["summoner"] == canonical
    with client.app.state.db.transaction() as conn:
        conn.execute("UPDATE player_summoners SET archetype='arcano-m', frame='argento' WHERE player_id=?", (spectator,))
    legacy = {**canonical, "frame": "none"}
    assert client.get("/api/player/summoner").json()["summoner"] == legacy
    assert client.get("/api/public/live-markets").json()["summoners"][spectator] == {"player_id": spectator, **legacy}
    assert client.put("/api/player/summoner", json=custom, headers=sign_in(spectator)).status_code == 200
    assert own_profile.headers["Cache-Control"] == "private, no-store"
    sign_in(first)
    summoners = client.get("/api/public/live-markets").json()["summoners"]
    assert summoners[spectator] == {"player_id": spectator, **canonical}
    assert first not in summoners
    defaults = client.get("/api/player/summoner").json()["summoner"]
    assert (defaults["archetype"], defaults["frame"], defaults["hair"]) == ("custom", "none", "short")
    sign_in(spectator)
    assert live["active"][live_id]["own"]["multiplier"] == payload["multiplier"]
    assert all(row["id"] != market["id"] for row in live["scheduled"])
    with client.app.state.db.transaction() as conn:
        conn.execute("UPDATE matches SET data_json=json_set(data_json,'$.result','p1_win') WHERE id=?", (match_id,))
    settled = client.get("/api/public/live-markets").json()
    assert settled["tickets"][0]["status"] == "won"
    assert settled["viewer"]["balance"] == initial - 5 + wager.json()["return"]
    assert client.get("/api/public/live-markets").json()["viewer"] == settled["viewer"]

    friendly_id = "68be09dc-8dab-4520-8934-1effe927215c"
    friendly_path = f"/api/life/live/{friendly_id}"
    friendly = {"format": "duel", "kind": "friendly", "sides": sides}
    sign_in(first)
    assert client.put(friendly_path, json=friendly, headers={"X-Mana-Live": "1"}).status_code == 204
    spectator_headers = sign_in(spectator)
    live_market = client.get("/api/public/live-markets").json()["active"][friendly_id]
    bet = {"market": live_market["id"], "selection": second, "amount": 5, "multiplier": live_market["quotes"][0]}
    sign_in(first)
    zero_life = [{**sides[0], "life": 0}, sides[1]]
    assert client.put(friendly_path, json={**friendly, "sides": zero_life}, headers={"X-Mana-Live": "1"}).status_code == 204
    spectator_headers = sign_in(spectator)
    assert not client.get("/api/public/live-markets").json()["active"][friendly_id]["betting_open"]
    assert client.post("/api/player/live-bets", json=bet, headers=spectator_headers).status_code == 409
    sign_in(first)
    assert client.put(friendly_path, json=friendly, headers={"X-Mana-Live": "1"}).status_code == 204
    spectator_headers = sign_in(spectator)
    assert client.post("/api/player/live-bets", json=bet, headers=spectator_headers).status_code == 201
    feedback = client.get(friendly_path + "/support", headers={"X-Mana-Live": "1"}).json()
    assert feedback["events"] == [{"player": second, "name": next(p["name"] for p in people if p["id"] == spectator),
                                    "amount": 5, "count": 1}]
    cursor = feedback["cursor"]
    assert client.get(friendly_path + f"/support?after={cursor}", headers={"X-Mana-Live": "1"}).json()["events"] == []
    assert client.post("/api/player/live-bets", json=bet, headers=sign_in(second)).status_code == 403
    assert client.delete(friendly_path + "?cancel=true", headers={"X-Mana-Live": "1"}).status_code == 204
    sign_in(spectator)
    refunded = client.get("/api/public/live-markets").json()
    assert refunded["tickets"][0]["status"] == "refunded"
    assert refunded["viewer"]["balance"] == settled["viewer"]["balance"]

    draw_id = "0e065a15-4f89-4859-9593-5c0caac9c079"
    draw_path = f"/api/life/live/{draw_id}"
    participant = sign_in(first)
    draw_sides = [{**side, "life": 20} for side in sides]
    assert client.put(draw_path, json={**friendly, "sides": draw_sides}, headers={"X-Mana-Live": "1"}).status_code == 204
    spectator_headers = sign_in(spectator)
    draw_market = client.get("/api/public/live-markets").json()["active"][draw_id]
    bet = {"market": draw_market["id"], "selection": first, "amount": 5, "multiplier": draw_market["quotes"][1]}
    assert client.post("/api/player/live-bets", json=bet, headers=spectator_headers).status_code == 201
    participant = sign_in(first)
    result = {
        "format": "duel", "session_id": draw_id, "started_at": "2026-11-25T18:00:00+00:00",
        "ended_at": "2026-11-25T18:10:00+00:00", "starting_life": 20, "changes": [], "winner": None,
        "players": [{"name": side["members"][0]["name"], "members": side["members"],
                     "initial_life": 20, "final_life": 20} for side in sides],
        "result_target": {"kind": "friendly", "proposer_id": first},
    }
    for _ in range(2):
        response = client.post("/api/life/games", json=result, headers=participant)
        assert response.status_code == 200 and response.json()["result_status"] == "stats_only"
    sign_in(spectator)
    drawn = client.get("/api/public/live-markets").json()
    assert drawn["tickets"][0]["status"] == "refunded"
    assert drawn["viewer"]["balance"] == settled["viewer"]["balance"]

def test_conservative_model_softens_sparse_elo_and_bounds_live():
    from app.duel_odds import live_adjustment, prediction, prematch_strength

    assert prediction(prematch_strength(500, 0, 100, 0, 0, 0)) == [50, 50]
    sparse = prediction(prematch_strength(500, 3, 100, 0, 0, 0))[0]
    established = prediction(prematch_strength(500, 100, 100, 0, 0, 0))[0]
    assert 50 < sparse < established
    assert live_adjustment(20, 10, 40, 20) == 0
    assert prediction(live_adjustment(20, 99999, 20, 0)) == [88, 12]
    assert prediction(live_adjustment(20, 0, 20, 99999)) == [12, 88]
    assert prediction(-0.0965 + live_adjustment(20, 20, 20, 1)) == [85, 15]
    assert abs(live_adjustment(20, 4, 20, 1) - 0.8 * __import__("math").log(1.5)) < 1e-12


def test_duel_evidence_uses_pre_match_elo_and_decays():
    from datetime import datetime, timezone

    from app.duel_odds import duel_strength, historical_evidence

    now = datetime(2026, 11, 27, tzinfo=timezone.utc)
    players = [
        {"id": pid, "name": pid, "active": True, "created_at": "2026-01-01", "inactive_at": None}
        for pid in ("a", "b")
    ]
    match = {"p1": "a", "p2": "b", "result": "p1_win", "elo_date": "2026-11-27 00:00:00"}
    recent = historical_evidence(players, [match], now=now)
    old = historical_evidence(players, [{**match, "elo_date": "2026-08-29 00:00:00"}], now=now)
    assert recent[1]["a"] == 0.5 / 7
    assert recent[2]["a", "b"] == 0.5 / 9
    assert old[2]["a", "b"] == 0.25 / 8.5
    assert duel_strength(["a", "b"], recent) == -duel_strength(["b", "a"], recent)


def test_live_audience_counts_distinct_active_tabs_and_expires(client, monkeypatch):
    from app import live as live_module

    game_id = "34c10f2f-ee91-4bc4-a5b1-67f30e2fbec2"
    other_id = "44c10f2f-ee91-4bc4-a5b1-67f30e2fbec2"
    game = {"format": "duel", "kind": "friendly", "sides": [
        {"members": [{"id": None, "name": name}], "initial": 20, "life": 20}
        for name in ("Ospite A", "Ospite B")
    ]}
    for key in (game_id, other_id):
        assert client.put(f"/api/life/live/{key}", json=game, headers={"X-Mana-Live": "1"}).status_code == 204
    first = {"X-Mana-Spectator": "a4c10f2f-ee91-4bc4-a5b1-67f30e2fbec2", "X-Mana-Live-View": game_id}
    second = {"X-Mana-Spectator": "b4c10f2f-ee91-4bc4-a5b1-67f30e2fbec2", "X-Mana-Live-View": "all"}

    def counts(headers=None):
        response = client.get("/api/public/live", headers=headers or {})
        assert response.headers["Cache-Control"] == "private, no-store"
        return {row["id"]: row["spectators"] for row in response.json()}

    assert counts() == {game_id: 0, other_id: 0}
    assert counts(first) == {game_id: 1, other_id: 0}
    assert counts(first) == {game_id: 1, other_id: 0}
    assert counts(second) == {game_id: 2, other_id: 1}
    assert counts({**first, "X-Mana-Live-View": other_id}) == {game_id: 1, other_id: 2}
    assert counts({"X-Mana-Spectator": "invalid", "X-Mana-Live-View": "all"}) == {game_id: 1, other_id: 2}
    now = live_module.monotonic() + live_module.SPECTATOR_TIMEOUT + 1
    monkeypatch.setattr(live_module, "monotonic", lambda: now)
    assert counts() == {game_id: 0, other_id: 0}


def test_group_live_markets_settle_against_official_results(client):
    from uuid import uuid4

    _, people = tournament_with_players(client, admin_headers(client), count=4)
    a, b, c, spectator = [person["id"] for person in people]

    def sign_in(player):
        response = client.post("/api/player/login", json={"player_id": player})
        assert response.status_code == 200
        return {"X-Player-CSRF": response.json()["csrf_token"]}

    with client.app.state.db.transaction() as conn:
        conn.executemany("""
            INSERT INTO result_proposals(id,proposer_id,opponent_id,winner_id,status,created_at)
            VALUES (?, ?, ?, ?, 'confirmed', '2026-11-25 12:00:00')
        """, [(f"group-fund-{i}", spectator, a, spectator) for i in range(10)])

    for mode, groups in (("team", [[c], sorted([a, b], reverse=True)]), ("ffa", [[a], [b], [c]])):
        game_id = str(uuid4())
        path = f"/api/life/live/{game_id}"
        names = {p["id"]: p["name"] for p in people}
        sides = [{"members": [{"id": pid, "name": names[pid]} for pid in group],
                  "initial": 20, "life": 20} for group in groups]
        snapshot = {"format": mode, "kind": "friendly", "sides": sides}
        sign_in(a)
        assert client.put(path, json=snapshot, headers={"X-Mana-Live": "1"}).status_code == 204
        headers = sign_in(spectator)
        market = client.get("/api/public/live-markets").json()["active"].get(game_id)
        assert market is not None
        assert market["players"] == [min(group) for group in groups]
        selection = market["players"][-1]
        payload = {"market": market["id"], "selection": selection, "amount": 5,
                   "multiplier": market["quotes"][-1]}
        assert client.post("/api/player/live-bets", json=payload, headers=sign_in(b)).status_code == 403
        headers = sign_in(spectator)
        if mode == "ffa":
            sign_in(a)
            sides[-1]["life"] = 0
            assert client.put(path, json=snapshot, headers={"X-Mana-Live": "1"}).status_code == 204
            headers = sign_in(spectator)
            reduced = client.get("/api/public/live-markets").json()["active"][game_id]
            assert reduced["betting_open"] and reduced["quotes"][-1] is None
            assert client.post("/api/player/live-bets", json=payload, headers=headers).status_code == 409
            sign_in(a)
            sides[-1]["life"] = 20
            assert client.put(path, json=snapshot, headers={"X-Mana-Live": "1"}).status_code == 204
            headers = sign_in(spectator)
        response = client.post("/api/player/live-bets", json=payload, headers=headers)
        assert response.status_code == 201, response.text
        headers = sign_in(a)
        changed = [{**side, "members": [dict(m) for m in side["members"]]} for side in sides]
        changed[-1]["members"][0]["id"] = spectator
        update = client.put(path, json={**snapshot, "sides": changed}, headers={"X-Mana-Live": "1"})
        assert update.status_code == 409
        feedback = client.get(path + "/support", headers={"X-Mana-Live": "1"}).json()
        assert feedback["events"] == [{"player": selection, "name": names[spectator], "amount": 5, "count": 1}]
        result_players = [{"name": " + ".join(m["name"] for m in side["members"]),
                           "members": side["members"], "initial_life": 20, "final_life": 20}
                          for side in sides]
        winner = result_players[-1]["name"]
        result = {"session_id": game_id, "format": mode, "starting_life": 20, "changes": [],
                  "started_at": "2026-11-25T18:00:00+00:00", "ended_at": "2026-11-25T18:10:00+00:00",
                  "players": result_players, "winner": winner,
                  "result_target": {"kind": "friendly", "proposer_id": a}}
        if mode == "ffa":
            result["placements"] = [winner, *[p["name"] for p in result_players[:-1]]]
        response = client.post("/api/life/games", json=result, headers=headers)
        assert response.status_code == 200 and response.json()["result_status"] == "confirmed", response.text
        sign_in(spectator)
        ticket = next(t for t in client.get("/api/public/live-markets").json()["tickets"]
                      if t["market"] == market["id"])
        assert ticket["status"] == "won"

def test_group_odds_scale_for_field_size_and_live_advantage():
    from types import SimpleNamespace
    from app.duel_odds import group_prediction

    def side(life):
        return SimpleNamespace(life=life, initial=20)

    equal = group_prediction("ffa", [side(20)] * 5, [0] * 5)
    assert equal == [20] * 5
    live = group_prediction("ffa", [side(30), side(0), side(10), side(10)], [0] * 4)
    assert abs(sum(live) - 100) < 1e-9
    assert live[0] > live[2] == live[3] > live[1] == 0
    assert group_prediction("team", [side(30), side(10)], (0, 0))[0] > 50
