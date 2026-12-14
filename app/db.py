"""SQLite persistence for Mana Arena.

All mutable tournament records are stored as JSON at the engine boundary.  The
relational keys still enforce ownership and historical player references.
"""
from __future__ import annotations

import json
import os
import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator


MUTATION_LOCK = threading.RLock()


def _dump(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def _load(value, fallback=None):
    return json.loads(value) if value else (fallback if fallback is not None else {})


class Database:
    def __init__(self, data_dir: str | Path):
        self.data_dir = Path(data_dir)
        self.db_dir = self.data_dir / "db"
        self.photos_dir = self.data_dir / "photos"
        self.path = self.db_dir / "mana-arena.sqlite3"

    def initialize(self) -> None:
        self.db_dir.mkdir(parents=True, exist_ok=True)
        self.photos_dir.mkdir(parents=True, exist_ok=True)
        with self.transaction() as conn:
            conn.executescript("""
                CREATE TABLE IF NOT EXISTS shop_events (
                    id INTEGER PRIMARY KEY, player TEXT NOT NULL, item TEXT NOT NULL,
                    week TEXT NOT NULL, action TEXT NOT NULL, cost INTEGER DEFAULT 0,
                    data TEXT DEFAULT "{}", game TEXT, created TEXT DEFAULT CURRENT_TIMESTAMP,
                    UNIQUE(game,player,item)
                );
                CREATE INDEX IF NOT EXISTS shop_owner ON shop_events(player,week);
                CREATE TABLE IF NOT EXISTS shop_stock(item TEXT PRIMARY KEY, quantity INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS shop_release(id INTEGER PRIMARY KEY, enabled INTEGER NOT NULL);
                INSERT OR IGNORE INTO shop_release VALUES(1,0);
                CREATE TABLE IF NOT EXISTS shop_partners(player TEXT PRIMARY KEY, offer TEXT, choice TEXT, device TEXT, attempts INTEGER DEFAULT 0, until INTEGER DEFAULT 0);
                CREATE UNIQUE INDEX IF NOT EXISTS unique_shop_partner ON shop_partners(choice) WHERE choice IS NOT NULL;
                CREATE TABLE IF NOT EXISTS shop_permissions(ticket TEXT PRIMARY KEY, player TEXT, device TEXT, game TEXT, expires INTEGER);
                CREATE TABLE IF NOT EXISTS shop_games(id TEXT PRIMARY KEY, owner TEXT, roster TEXT, result TEXT, created INTEGER);
                CREATE TABLE IF NOT EXISTS admin (
                    id INTEGER PRIMARY KEY CHECK(id=1), username TEXT NOT NULL,
                    salt BLOB NOT NULL, password_hash BLOB NOT NULL, revision INTEGER NOT NULL DEFAULT 1
                );
                CREATE TABLE IF NOT EXISTS sessions (
                    nonce TEXT PRIMARY KEY, username TEXT NOT NULL, expires_at INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS players (
                    id TEXT PRIMARY KEY, name TEXT NOT NULL, photo TEXT, active INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS tournaments (
                    id TEXT PRIMARY KEY, config_json TEXT NOT NULL, frozen_config_json TEXT,
                    status TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
                    warnings_json TEXT NOT NULL DEFAULT '[]', champion_id TEXT,
                    archived_from TEXT,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS entrants (
                    tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
                    player_id TEXT NOT NULL REFERENCES players(id), seed INTEGER NOT NULL,
                    withdrawn INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(tournament_id, player_id)
                );
                CREATE TABLE IF NOT EXISTS matches (
                    id TEXT PRIMARY KEY, tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
                    round_no INTEGER NOT NULL, table_no INTEGER NOT NULL, data_json TEXT NOT NULL,
                    UNIQUE(tournament_id, round_no, table_no)
                );
                CREATE TABLE IF NOT EXISTS withdrawals (
                    tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE,
                    player_id TEXT NOT NULL REFERENCES players(id), effective_round INTEGER NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY(tournament_id,player_id)
                );
                CREATE TABLE IF NOT EXISTS audit (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, tournament_id TEXT REFERENCES tournaments(id) ON DELETE CASCADE,
                    action TEXT NOT NULL, detail_json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
            """)
            conn.executescript("""
                CREATE TABLE IF NOT EXISTS player_credentials (player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE, salt BLOB NOT NULL, password_hash BLOB NOT NULL);
                CREATE TABLE IF NOT EXISTS player_sessions (token_hash TEXT PRIMARY KEY, player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE, csrf TEXT NOT NULL, expires_at INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS round_reveals (tournament_id TEXT NOT NULL REFERENCES tournaments(id) ON DELETE CASCADE, player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE, round_no INTEGER NOT NULL, fingerprint TEXT NOT NULL, PRIMARY KEY(tournament_id,player_id,round_no));
                CREATE TABLE IF NOT EXISTS result_proposals (id TEXT PRIMARY KEY, proposer_id TEXT NOT NULL REFERENCES players(id), opponent_id TEXT NOT NULL REFERENCES players(id), tournament_id TEXT REFERENCES tournaments(id) ON DELETE CASCADE, match_id TEXT, winner_id TEXT NOT NULL REFERENCES players(id), status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
                CREATE TABLE IF NOT EXISTS team_results (id TEXT PRIMARY KEY, proposer_id TEXT NOT NULL REFERENCES players(id), winning_team TEXT NOT NULL CHECK(winning_team IN ('a','b')), status TEXT NOT NULL DEFAULT 'pending', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
                CREATE TABLE IF NOT EXISTS team_result_players (result_id TEXT NOT NULL REFERENCES team_results(id) ON DELETE CASCADE, player_id TEXT NOT NULL REFERENCES players(id), team TEXT NOT NULL CHECK(team IN ('a','b')), confirmed INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(result_id,player_id));
                CREATE TABLE IF NOT EXISTS ffa_results (id TEXT PRIMARY KEY, placements TEXT NOT NULL, created_at TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS mana_bets (
                    id INTEGER PRIMARY KEY, market TEXT NOT NULL, match_id TEXT NOT NULL, tournament_id TEXT,
                    p1 TEXT NOT NULL, p2 TEXT NOT NULL, bettor TEXT NOT NULL, selection TEXT NOT NULL,
                    amount INTEGER NOT NULL CHECK(amount >= 5 AND amount % 5 = 0), multiplier INTEGER NOT NULL,
                    created_at INTEGER NOT NULL, status TEXT NOT NULL DEFAULT 'pending', group_roster TEXT
                );
                CREATE UNIQUE INDEX IF NOT EXISTS mana_active_bet ON mana_bets(market,bettor) WHERE status!='refunded';
                CREATE TABLE IF NOT EXISTS live_tournament_markets (
                    match_id TEXT PRIMARY KEY REFERENCES matches(id) ON DELETE CASCADE, session_id TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS player_summoners (
                    player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
                    name TEXT NOT NULL DEFAULT '', archetype TEXT NOT NULL DEFAULT 'arcano',
                    theme TEXT NOT NULL DEFAULT 'viola', frame TEXT NOT NULL DEFAULT 'oro'
                );
                CREATE TABLE IF NOT EXISTS life_result_links (session_id TEXT PRIMARY KEY, kind TEXT NOT NULL, result_id TEXT);
                CREATE TABLE IF NOT EXISTS summoner_achievement_launch (
                    id INTEGER PRIMARY KEY CHECK(id=1), starts_at TEXT, audit_id INTEGER NOT NULL DEFAULT 0
                );
                CREATE TABLE IF NOT EXISTS summoner_legacy_options (
                    player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE, options_json TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS summoner_achievements (
                    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
                    achievement TEXT NOT NULL, reached_at TEXT NOT NULL, event TEXT NOT NULL,
                    PRIMARY KEY(player_id,achievement)
                );
            """)
            bet_columns = {row["name"] for row in conn.execute("PRAGMA table_info(mana_bets)")}
            if "group_roster" not in bet_columns:
                conn.execute("ALTER TABLE mana_bets ADD COLUMN group_roster TEXT")
            summoner_columns = {row[1] for row in conn.execute("PRAGMA table_info(player_summoners)")}
            for column, default in (("hair", "short"), ("eyes", "natural"), ("robe", "arcane"), ("scarf", "none")):
                if column not in summoner_columns:
                    conn.execute(f"ALTER TABLE player_summoners ADD COLUMN {column} TEXT NOT NULL DEFAULT '{default}'")
            player_columns = {row[1] for row in conn.execute("PRAGMA table_info(players)")}
            if "avatar_hue" not in player_columns:
                conn.execute("ALTER TABLE players ADD COLUMN avatar_hue INTEGER NOT NULL DEFAULT 215")
            if "avatar_color" not in player_columns:
                conn.execute("ALTER TABLE players ADD COLUMN avatar_color TEXT")
            columns = {row[1] for row in conn.execute("PRAGMA table_info(tournaments)")}
            if "archived_from" not in columns:
                conn.execute("ALTER TABLE tournaments ADD COLUMN archived_from TEXT")
            installed = conn.execute("INSERT OR IGNORE INTO summoner_achievement_launch(id) VALUES (1)")
            if installed.rowcount:
                conn.execute("""
                    INSERT INTO summoner_legacy_options
                    SELECT player_id,json_object('theme',theme,'frame',frame,'hair',hair,
                                                 'eyes',eyes,'robe',robe,'scarf',scarf)
                    FROM player_summoners
                """)
            if os.environ.get("START_SUMMONER_ACHIEVEMENTS", "").strip().lower() == "true":
                conn.execute("""
                    UPDATE summoner_achievement_launch SET starts_at=CURRENT_TIMESTAMP,
                        audit_id=(SELECT COALESCE(MAX(id),0) FROM audit)
                    WHERE id=1 AND starts_at IS NULL
                """)
            conn.execute("PRAGMA user_version=2")

    @contextmanager
    def transaction(self) -> Iterator[sqlite3.Connection]:
        self.db_dir.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(self.path, timeout=15, isolation_level="DEFERRED", check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        conn.execute("PRAGMA busy_timeout=15000")
        try:
            conn.execute("BEGIN IMMEDIATE")
            yield conn
            conn.commit()
        except BaseException:
            conn.rollback()
            raise
        finally:
            conn.close()

    def health(self) -> bool:
        with self.transaction() as conn:
            result = conn.execute("PRAGMA quick_check").fetchone()
            if not result or result[0] != "ok":
                raise sqlite3.DatabaseError("SQLite quick_check did not return ok")
        return True

    @staticmethod
    def admin_row(conn):
        row = conn.execute("SELECT * FROM admin WHERE id=1").fetchone()
        return dict(row) if row else None

    @staticmethod
    def insert_admin(conn, username, salt, password_hash):
        conn.execute("INSERT INTO admin(id,username,salt,password_hash) VALUES(1,?,?,?)", (username, salt, password_hash))

    @staticmethod
    def public_player(row):
        return {"id": row["id"], "name": row["name"], "photo_url": f"/photos/{row['photo']}" if row["photo"] else None, "avatar_hue": row["avatar_hue"], "avatar_color": row["avatar_color"]}

    @staticmethod
    def player(row):
        return {**Database.public_player(row), "active": bool(row["active"])}

    @staticmethod
    def tournament(row):
        return {"id": row["id"], "config": _load(row["config_json"]), "frozen_config": _load(row["frozen_config_json"]) if row["frozen_config_json"] else None,
                "status": row["status"], "revision": row["revision"], "warnings": _load(row["warnings_json"], []), "champion_id": row["champion_id"],
                "archived_from": row["archived_from"]}

    @staticmethod
    def get_tournament(conn, tid):
        row = conn.execute("SELECT * FROM tournaments WHERE id=?", (tid,)).fetchone()
        return Database.tournament(row) if row else None

    @staticmethod
    def get_entrants(conn, tid):
        rows = conn.execute("SELECT e.*,p.name,p.photo,p.active,p.avatar_hue,p.avatar_color FROM entrants e JOIN players p ON p.id=e.player_id WHERE e.tournament_id=? ORDER BY e.seed,e.player_id", (tid,)).fetchall()
        return [{"id": r["player_id"], "seed": r["seed"], "withdrawn": bool(r["withdrawn"]), "avatar_hue": r["avatar_hue"], "avatar_color": r["avatar_color"], "name": r["name"], "photo_url": f"/photos/{r['photo']}" if r["photo"] else None} for r in rows]

    @staticmethod
    def get_matches(conn, tid):
        rows = conn.execute("SELECT id,data_json FROM matches WHERE tournament_id=? ORDER BY round_no,table_no", (tid,)).fetchall()
        return [{"id": r["id"], **_load(r["data_json"])} for r in rows]

    @staticmethod
    def get_withdrawals(conn, tid):
        rows = conn.execute("SELECT player_id,effective_round,created_at FROM withdrawals WHERE tournament_id=? ORDER BY effective_round,created_at", (tid,)).fetchall()
        return [dict(row) for row in rows]

    @staticmethod
    def save_matches(conn, tid, matches):
        conn.execute("DELETE FROM matches WHERE tournament_id=?", (tid,))
        import uuid
        for match in matches:
            row = dict(match)
            mid = row.pop("id", None) or str(uuid.uuid4())
            conn.execute("INSERT INTO matches(id,tournament_id,round_no,table_no,data_json) VALUES(?,?,?,?,?)",
                         (mid, tid, int(row["round"]), int(row.get("table", 0)), _dump(row)))

    @staticmethod
    def audit(conn, tid, action, detail=None):
        conn.execute("INSERT INTO audit(tournament_id,action,detail_json) VALUES(?,?,?)", (tid, action, _dump(detail or {})))

