"""Ranking routes."""
from __future__ import annotations

from fastapi import Depends, FastAPI
from fastapi.responses import Response
from .live import load_summoner
from .trueskill_ranking import trueskill_comparison
from .service import global_elo_from_db, global_elo_history, player_statistics
from .summoner_achievements import achievement_state
from .http_common import _detail


def register_ranking(application: FastAPI, db, admin_session):
    def ranking_player(row, rank):
        return {"rank": rank, "id": row["id"], "name": row["name"], "rating": row["rating"],
                "matches": row["matches"], "wins": row["wins"], "draws": row["draws"], "losses": row["losses"],
                "mana_fragments": row["mana_fragments"],
                "can_spend_mana_fragments": rank > 3,
                "photo_url": f"/photos/{row['photo']}" if row.get("photo") else None,
                "avatar_hue": row["avatar_hue"], "avatar_color": row["avatar_color"]}

    @application.get("/api/admin/trueskill")
    def admin_trueskill(response: Response, session=Depends(admin_session)):
        response.headers["Cache-Control"] = "no-store"
        with db.transaction() as conn:
            return trueskill_comparison(conn)

    @application.get("/api/public/ranking")
    def public_ranking():
        with db.transaction() as conn:
            rows = global_elo_from_db(conn, include_movement=True)
            return [{**ranking_player(row, rank), "movement": row["movement"]}
                    for rank, row in enumerate(rows, 1)]

    @application.get("/api/public/ranking/history")
    def public_ranking_history():
        with db.transaction() as conn:
            return global_elo_history(conn)

    @application.get("/api/public/players/{player_id}/statistics")
    def public_player_statistics(player_id: str):
        with db.transaction() as conn:
            stats = player_statistics(conn, player_id)
            if stats is None:
                _detail(404, "Profilo non disponibile.")
            stats["player"] = ranking_player(stats["player"], stats["player"]["rank"])
            stats["summoner"] = load_summoner(conn, player_id, stats["player"]["name"])
            achievements = achievement_state(conn, player_id)
            stats['achievements'] = {key: achievements[key] for key in ('starts_at', 'items')}
            return stats
