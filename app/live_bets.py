"""Mana bets and settlement against official results."""
import json
from datetime import datetime, timezone

from .db import Database


def quote(probability, maximum=300):
    return min(maximum, max(105, int(9000 / probability)))


def tournament_market(conn, tournament_id, match_id):
    row = conn.execute("""
        SELECT m.data_json, t.status, t.config_json FROM matches m
        JOIN tournaments t ON t.id=m.tournament_id
        WHERE m.id=? AND m.tournament_id=?
    """, (match_id, tournament_id)).fetchone()
    if not row:
        return None
    match = json.loads(row["data_json"])
    match.update(status=row["status"], tournament_name=json.loads(row["config_json"])["name"])
    return match


def group_roster(format, sides):
    return json.dumps([format, sorted(sorted(side) for side in sides)])


def group_settlement(conn, bet, result):
    format, groups = json.loads(bet["group_roster"])
    if result["kind"] != format:
        return "refunded"
    if format == "ffa":
        row = conn.execute("SELECT placements FROM ffa_results WHERE id=?", (result["result_id"],)).fetchone()
        placements = json.loads(row["placements"]) if row else []
        if set(placements) != {pid for side in groups for pid in side}:
            return "refunded"
        return "won" if placements[0] == bet["selection"] else "lost"
    row = conn.execute("""
        SELECT r.status, r.winning_team, p.team
        FROM team_results r JOIN team_result_players p ON p.result_id=r.id
        WHERE r.id=? AND p.player_id=?
    """, (result["result_id"], bet["selection"])).fetchone()
    if not row or row["status"] != "confirmed":
        return "refunded"
    return "won" if row["team"] == row["winning_team"] else "lost"


def settlement(conn, bet):
    if bet["tournament_id"]:
        match = tournament_market(conn, bet["tournament_id"], bet["match_id"])
        if not match or match.get("void") or match.get("bye") or [match.get("p1"), match.get("p2")] != [bet["p1"], bet["p2"]]:
            return "refunded"
        outcome = match.get("result")
        if outcome in ("p1_win", "p2_win"):
            winner = bet["p1"] if outcome == "p1_win" else bet["p2"]
            return "won" if winner == bet["selection"] else "lost"
        if outcome or match["status"] != "active":
            return "refunded"
        return "pending"
    result = conn.execute("""
        SELECT l.kind, l.result_id, r.proposer_id, r.opponent_id, r.winner_id, r.status
        FROM life_result_links l LEFT JOIN result_proposals r ON r.id=l.result_id
        WHERE l.session_id=?
    """, (bet["match_id"],)).fetchone()
    if result:
        if bet["group_roster"]:
            return group_settlement(conn, bet, result)
        if result["kind"] == "single" and result["status"] == "confirmed" and (
            {result["proposer_id"], result["opponent_id"]} == {bet["p1"], bet["p2"]}
        ):
            return "won" if result["winner_id"] == bet["selection"] else "lost"
        return "refunded"
    if bet["created_at"] <= int(datetime.now(timezone.utc).timestamp()) - 86400:
        return "refunded"
    return "pending"


def settle_mana_bets(conn):
    for bet in conn.execute("SELECT * FROM mana_bets WHERE status='pending'").fetchall():
        status = settlement(conn, bet)
        if status != "pending":
            conn.execute("UPDATE mana_bets SET status=? WHERE id=?", (status, bet["id"]))


def balance_changes(conn):
    settle_mana_bets(conn)
    rows = conn.execute("""
        SELECT bettor, SUM(CASE status WHEN 'refunded' THEN 0
            WHEN 'won' THEN amount * multiplier / 100 - amount ELSE -amount END) AS delta
        FROM mana_bets GROUP BY bettor
    """)
    return {row["bettor"]: row["delta"] for row in rows}


def public_market(conn, market, ids, prediction, viewer, *, maximum=300):
    quotes = [quote(chance, maximum) if chance else None for chance in prediction]
    totals = dict(conn.execute("""
        SELECT selection, SUM(amount) FROM mana_bets WHERE market=? AND status!='refunded'
        GROUP BY selection
    """, (market,)))
    own = conn.execute("SELECT selection, amount, multiplier, status FROM mana_bets WHERE market=? AND bettor=? AND status!='refunded' ORDER BY id DESC LIMIT 1",
                       (market, viewer)).fetchone()
    counts = dict(conn.execute("""
        SELECT selection, COUNT(*) FROM mana_bets WHERE market=? AND status!='refunded'
        GROUP BY selection
    """, (market,)))
    recent = [dict(row) for row in conn.execute("""
        SELECT b.id, b.selection, b.amount, b.created_at,
               CASE WHEN ? IS NOT NULL THEN p.name ELSE NULL END AS name
        FROM mana_bets b LEFT JOIN players p ON p.id=b.bettor
        WHERE b.market=? AND b.status!='refunded'
        ORDER BY b.id DESC LIMIT 10
    """, (viewer, market))]
    return {"id": market, "players": ids, "quotes": quotes, "totals": [totals.get(pid, 0) for pid in ids],
            "counts": [counts.get(pid, 0) for pid in ids], "recent": recent,
            "own": dict(own) if own else None, "participant": viewer in ids}
