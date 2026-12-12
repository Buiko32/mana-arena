"""Tie each player reveal to the exact pairings of a round."""
import hashlib
import json


def round_fingerprint(matches, current):
    data = [[m["id"], m.get("p1"), m.get("p2")] for m in matches if m["round"] == current]
    return hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()


def reveal_state(conn, tid, matches, pid):
    if not matches:
        return None, True
    pending = [m["round"] for m in matches if not m.get("result") and not m.get("void")]
    current = min(pending) if pending else max(m["round"] for m in matches)
    if not pid:
        return current, False
    row = conn.execute(
        "SELECT fingerprint FROM round_reveals WHERE tournament_id=? AND player_id=? AND round_no=?",
        (tid, pid, current),
    ).fetchone()
    return current, bool(row and row["fingerprint"] == round_fingerprint(matches, current))
