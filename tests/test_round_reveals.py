import hashlib
import sqlite3

from app.round_reveals import reveal_state


def test_reveal_survives_upgrade_but_expires_when_pairings_change():
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.execute("CREATE TABLE round_reveals(tournament_id, player_id, round_no, fingerprint)")
    # Existing installations use the default JSON separators and match order.
    fingerprint = hashlib.sha256(b'[["m1", "a", "b"], ["m2", "c", null]]').hexdigest()
    db.execute("INSERT INTO round_reveals VALUES ('t', 'a', 1, ?)", (fingerprint,))
    matches = [
        {"id": "m1", "round": 1, "p1": "a", "p2": "b"},
        {"id": "m2", "round": 1, "p1": "c"},
    ]
    assert reveal_state(db, "t", matches, "a") == (1, True)
    assert reveal_state(db, "t", matches, "b") == (1, False)
    matches[1]["p1"] = "d"
    assert reveal_state(db, "t", matches, "a") == (1, False)
    db.close()
