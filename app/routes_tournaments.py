"""Tournaments routes."""
from __future__ import annotations

import csv
import io
import json
import secrets
import uuid
from fastapi import Depends, FastAPI, Request
from fastapi.responses import Response
from .tournament_results import _advance_completed_round, _bump, _finalize_if_done, _persist_match_rows
from . import engine
from .db import Database, MUTATION_LOCK, _dump
from .service import public_rounds, safe_csv, global_elo_from_db, elo_snapshot, elo_changes
from .http_common import _detail, _json, _cfg, _row_tournament

def _set_champion(conn, tid, champ):
    conn.execute("UPDATE tournaments SET champion_id=? WHERE id=?", (champ, tid))


def register_tournaments(application: FastAPI, db, admin_session, admin_write, allow_admin_result_override):
    @application.get("/api/admin/tournaments")
    def admin_tournaments(session=Depends(admin_session)):
        with db.transaction() as conn:
            rows = conn.execute("SELECT * FROM tournaments ORDER BY created_at DESC,id").fetchall()
            return [Database.tournament(row) for row in rows]

    @application.post("/api/admin/tournaments", status_code=201)
    async def create_tournament(request: Request, session=Depends(admin_write)):
        body = await _json(request); cfg = _cfg(body.get("config"))
        tid = str(uuid.uuid4())
        with MUTATION_LOCK, db.transaction() as conn:
            conn.execute("INSERT INTO tournaments(id,config_json,status) VALUES(?,?,'draft')", (tid, _dump(cfg)))
            Database.audit(conn, tid, "tournament_created", {"name": cfg["name"]})
            return Database.get_tournament(conn, tid)

    @application.get("/api/admin/tournaments/{tid}")
    def admin_tournament(tid: str, session=Depends(admin_session)):
        with db.transaction() as conn:
            tournament = _row_tournament(conn, tid)
            entrants = Database.get_entrants(conn, tid)
            matches = Database.get_matches(conn, tid)
            cfg = tournament["frozen_config"] or tournament["config"]
            return {**tournament, "entrants": entrants, "matches": matches,
                    "rounds": public_rounds(matches),
                    "standings": engine.calculate_standings(cfg, entrants, matches)}

    @application.put("/api/admin/tournaments/{tid}/config")
    async def update_config(tid: str, request: Request, confirm_rollback: bool = False, session=Depends(admin_write)):
        body = await _json(request); cfg = _cfg(body.get("config"))
        with MUTATION_LOCK, db.transaction() as conn:
            tournament = _row_tournament(conn, tid)
            if tournament["status"] in ("completed", "archived"):
                matches = Database.get_matches(conn, tid)
                _detail(409, "Riapri esplicitamente il torneo prima di confermare il rollback.", requires_reopen=True, requires_confirmation=bool(confirm_rollback),
                        affected_rounds=sorted({m["round"] for m in matches}), affected_results=sum(bool(m.get("result")) for m in matches))
            matches = Database.get_matches(conn, tid)
            if tournament["status"] != "draft" and not confirm_rollback:
                _detail(409, "La configurazione è congelata; conferma il rollback completo.", requires_confirmation=True,
                        affected_rounds=sorted({m["round"] for m in matches}), affected_results=sum(bool(m.get("result")) for m in matches))
            if confirm_rollback and tournament["status"] != "draft":
                conn.execute("UPDATE result_proposals SET status='invalidated' WHERE tournament_id=?", (tid,))
                conn.execute("DELETE FROM matches WHERE tournament_id=?", (tid,))
                conn.execute("UPDATE entrants SET withdrawn=0 WHERE tournament_id=?", (tid,))
                conn.execute("DELETE FROM withdrawals WHERE tournament_id=?", (tid,))
                Database.audit(conn, tid, "full_rollback_for_config", {"rounds": sorted({m["round"] for m in matches}), "results": sum(bool(m.get("result")) for m in matches)})
            _bump(conn, tid, status="draft", config=cfg, frozen={})
            conn.execute("UPDATE tournaments SET frozen_config_json=NULL,champion_id=NULL WHERE id=?", (tid,))
            Database.audit(conn, tid, "config_updated", {"name": cfg["name"]})
            return Database.get_tournament(conn, tid)

    @application.delete("/api/admin/tournaments/{tid}")
    def delete_tournament(tid: str, session=Depends(admin_write)):
        with MUTATION_LOCK, db.transaction() as conn:
            tournament = _row_tournament(conn, tid)
            if tournament["status"] != "draft":
                _detail(409, "Solo i tornei in bozza possono essere eliminati.")
            conn.execute("DELETE FROM tournaments WHERE id=?", (tid,))
        return {"ok": True}

    @application.post("/api/admin/tournaments/{tid}/entrants")
    async def add_entrants(tid: str, request: Request, session=Depends(admin_write)):
        body = await _json(request); ids = body.get("player_ids")
        if not isinstance(ids, list) or len(ids) > 64 or len(set(ids)) != len(ids) or any(not isinstance(x, str) for x in ids):
            _detail(422, "Seleziona un elenco valido di giocatori senza duplicati.")
        with MUTATION_LOCK, db.transaction() as conn:
            tournament = _row_tournament(conn, tid)
            if tournament["status"] != "draft": _detail(409, "Le iscrizioni sono chiuse dopo l'avvio.")
            current = Database.get_entrants(conn, tid)
            if len(current) + len(ids) > 64: _detail(422, "Un torneo può avere al massimo 64 partecipanti.")
            for pid in ids:
                player_row = conn.execute("SELECT id FROM players WHERE id=? AND active=1", (pid,)).fetchone()
                if not player_row: _detail(422, "Uno dei giocatori selezionati non esiste o non è disponibile.")
                if any(p["id"] == pid for p in current): _detail(409, "Il giocatore è già iscritto al torneo.")
                seed = max((p["seed"] for p in current), default=0) + 1
                conn.execute("INSERT INTO entrants(tournament_id,player_id,seed) VALUES(?,?,?)", (tid, pid, seed))
                current.append({"id": pid, "seed": seed})
            Database.audit(conn, tid, "entrants_added", {"player_ids": ids})
            _bump(conn, tid)
            return Database.get_entrants(conn, tid)

    @application.put("/api/admin/tournaments/{tid}/entrants/{player_id}")
    async def seed_entrant(tid: str, player_id: str, request: Request, session=Depends(admin_write)):
        body = await _json(request); seed = body.get("seed")
        if not isinstance(seed, int) or isinstance(seed, bool) or seed < 1: _detail(422, "La testa di serie deve essere un intero positivo.")
        with MUTATION_LOCK, db.transaction() as conn:
            tournament = _row_tournament(conn, tid)
            if tournament["status"] != "draft": _detail(409, "Le teste di serie sono congelate dopo l'avvio.")
            row = conn.execute("SELECT 1 FROM entrants WHERE tournament_id=? AND player_id=?", (tid, player_id)).fetchone()
            if not row: _detail(404, "Iscrizione non trovata.")
            count = conn.execute("SELECT COUNT(*) FROM entrants WHERE tournament_id=?", (tid,)).fetchone()[0]
            if seed > max(1, count): _detail(422, "La testa di serie deve rientrare nel numero degli iscritti.")
            current = conn.execute("SELECT seed FROM entrants WHERE tournament_id=? AND player_id=?", (tid, player_id)).fetchone()[0]
            other = conn.execute("SELECT player_id FROM entrants WHERE tournament_id=? AND seed=? AND player_id<>?", (tid, seed, player_id)).fetchone()
            conn.execute("UPDATE entrants SET seed=? WHERE tournament_id=? AND player_id=?", (seed, tid, player_id))
            if other:
                conn.execute("UPDATE entrants SET seed=? WHERE tournament_id=? AND player_id=?", (current, tid, other["player_id"]))
            Database.audit(conn, tid, "entrant_seed_changed", {"player_id": player_id, "seed": seed})
            _bump(conn, tid)
            return Database.get_entrants(conn, tid)

    @application.delete("/api/admin/tournaments/{tid}/entrants/{player_id}")
    def remove_entrant(tid: str, player_id: str, session=Depends(admin_write)):
        with MUTATION_LOCK, db.transaction() as conn:
            tournament = _row_tournament(conn, tid)
            if tournament["status"] != "draft": _detail(409, "Le iscrizioni sono congelate dopo l'avvio.")
            cur = conn.execute("DELETE FROM entrants WHERE tournament_id=? AND player_id=?", (tid, player_id))
            if not cur.rowcount: _detail(404, "Iscrizione non trovata.")
            Database.audit(conn, tid, "entrant_removed", {"player_id": player_id}); _bump(conn, tid)
            return Database.get_entrants(conn, tid)

    @application.post("/api/admin/tournaments/{tid}/start")
    async def start_tournament(tid: str, request: Request, session=Depends(admin_write)):
        body = await _json(request)
        with MUTATION_LOCK, db.transaction() as conn:
            tournament = _row_tournament(conn, tid)
            if tournament["status"] != "draft": _detail(409, "Il torneo non è più una bozza.")
            entrants = Database.get_entrants(conn, tid)
            if not 2 <= len(entrants) <= 64: _detail(422, "Il torneo deve avere da 2 a 64 partecipanti.")
            cfg = dict(tournament["config"])
            if cfg["seeding"] == "random":
                import random
                seed_value = secrets.randbelow(2**31 - 1) + 1
                ordered = list(entrants); random.Random(seed_value).shuffle(ordered)
                for index, person in enumerate(ordered, 1):
                    conn.execute("UPDATE entrants SET seed=? WHERE tournament_id=? AND player_id=?", (index, tid, person["id"]))
                cfg["random_seed"] = seed_value
                entrants = Database.get_entrants(conn, tid)
            engine.validate_config(cfg)
            schedule = {"matches": [], "warnings": []}
            if cfg["structure"] in ("league", "single_elim"):
                schedule = engine.make_schedule(cfg, entrants)
                rows = []
                for match in schedule["matches"]:
                    if match.get("bye") and match.get("result") is None:
                        match = engine.apply_result(cfg, match, {"result": "bye", "p1_games": 0, "p2_games": 0})
                    rows.append(match)
                schedule["matches"] = rows
                _persist_match_rows(conn, tid, rows)
            conn.execute("UPDATE tournaments SET status='active',frozen_config_json=?,warnings_json=?,champion_id=NULL,revision=revision+1 WHERE id=?",
                         (_dump(cfg), _dump(schedule["warnings"]), tid))
            Database.audit(conn, tid, "tournament_started", {"random_seed": cfg.get("random_seed"), "entrant_count": len(entrants)})
            current = Database.get_tournament(conn, tid)
            _finalize_if_done(conn, current, entrants, schedule["matches"])
            return {**Database.get_tournament(conn, tid), "entrants": Database.get_entrants(conn, tid), "matches": Database.get_matches(conn, tid)}

    @application.post("/api/admin/tournaments/{tid}/seed-from-ranking")
    def seed_from_ranking(tid: str, session=Depends(admin_write)):
        with MUTATION_LOCK, db.transaction() as conn:
            tournament = _row_tournament(conn, tid)
            if tournament["status"] != "draft": _detail(409, "I seed possono essere aggiornati solo in bozza.")
            entrants = Database.get_entrants(conn, tid)
            ranks = {row['id']: index for index, row in enumerate(global_elo_from_db(conn))}
            ordered = sorted(entrants, key=lambda p: (ranks.get(p['id'], 10**9), p['seed'], p['id']))
            for index, player in enumerate(ordered, 1):
                conn.execute("UPDATE entrants SET seed=? WHERE tournament_id=? AND player_id=?", (index, tid, player['id']))
            cfg = dict(tournament["config"]); cfg["seeding"] = "manual"
            Database.audit(conn, tid, "seeds_from_global_ranking", {"player_ids": [p['id'] for p in ordered]})
            _bump(conn, tid, config=cfg)
            return {"entrants": Database.get_entrants(conn, tid)}

    @application.post("/api/admin/tournaments/{tid}/rounds/next")
    async def next_round(tid: str, request: Request, session=Depends(admin_write)):
        body = await _json(request)
        with MUTATION_LOCK, db.transaction() as conn:
            tournament = _row_tournament(conn, tid)
            if tournament["status"] != "active": _detail(409, "Il torneo non è attivo.")
            cfg = tournament["frozen_config"] or tournament["config"]
            if cfg["structure"] == "league": _detail(409, "Il calendario del campionato viene creato all'avvio.")
            matches = Database.get_matches(conn, tid)
            latest_round = max((m["round"] for m in matches), default=0)
            latest = [m for m in matches if m["round"] == latest_round]
            if latest and any(m.get("result") is None for m in latest):
                _detail(409, "Completa tutti gli incontri del turno corrente prima di crearne un altro.", round=latest_round)
            entrants = Database.get_entrants(conn, tid)
            number = latest_round + 1
            schedule = engine.make_round(cfg, entrants, matches, number)
            if not schedule["matches"]:
                _detail(409, "Non è possibile creare un altro turno.")
            new = []
            for match in schedule["matches"]:
                if match.get("bye") and match.get("result") is None:
                    match = engine.apply_result(cfg, match, {"result": "bye", "p1_games": 0, "p2_games": 0})
                new.append(match)
            matches.extend(new)
            _persist_match_rows(conn, tid, matches)
            warnings = tournament["warnings"] + schedule["warnings"]
            _bump(conn, tid, warnings=warnings)
            Database.audit(conn, tid, "round_created", {"round": number, "matches": len(new), "warnings": schedule["warnings"]})
            _finalize_if_done(conn, tournament, entrants, matches)
            return {"round": number, "matches": [m for m in Database.get_matches(conn, tid) if m["round"] == number], "warnings": schedule["warnings"], "revision": Database.get_tournament(conn, tid)["revision"]}

    @application.put("/api/admin/tournaments/{tid}/matches/{match_id}/result")
    async def set_result(tid: str, match_id: str, request: Request, session=Depends(admin_write)):
        if not allow_admin_result_override: _detail(403, "Il risultato deve essere registrato da un partecipante.")
        body = await _json(request)
        if set(body) - {"result", "p1_games", "p2_games"}: _detail(422, "Il corpo del risultato contiene campi non supportati.")
        if body.get("result") not in ("p1_win", "p2_win"): _detail(422, "Seleziona uno dei due vincitori.")
        with MUTATION_LOCK, db.transaction() as conn:
            tournament = _row_tournament(conn, tid)
            if tournament["status"] != "active": _detail(409, "Il torneo non è attivo.")
            cfg = tournament["frozen_config"] or tournament["config"]
            matches = Database.get_matches(conn, tid)
            found = next((m for m in matches if m["id"] == match_id), None)
            if not found: _detail(404, "Incontro non trovato.")
            if found.get("result") is not None: _detail(409, "L'incontro è già stato registrato. Usa il rollback per correggerlo.")
            entrants = Database.get_entrants(conn, tid)
            try:
                finalized = engine.apply_result(cfg, found, body)
            except ValueError as exc:
                _detail(422, str(exc))
            before = elo_snapshot(conn, (found["p1"], found["p2"]))
            matches[matches.index(found)] = finalized
            _persist_match_rows(conn, tid, matches)
            _bump(conn, tid)
            Database.audit(conn, tid, "match_result_recorded", {"match_id": match_id, "round": found["round"], "result": finalized["result"]})
            _advance_completed_round(conn, tournament, entrants, matches)
            return {"id": match_id, **finalized, "status": Database.get_tournament(conn, tid)["status"], "elo_changes": elo_changes(conn, before)}

    @application.post("/api/admin/tournaments/{tid}/withdrawals")
    async def withdraw(tid: str, request: Request, session=Depends(admin_write)):
        if not allow_admin_result_override: _detail(403, "I ritiri automatici non sono disponibili. Il risultato deve essere registrato da un partecipante.")
        body = await _json(request); pid = body.get("player_id")
        if not isinstance(pid, str): _detail(422, "Seleziona un partecipante.")
        with MUTATION_LOCK, db.transaction() as conn:
            tournament = _row_tournament(conn, tid)
            if tournament["status"] != "active": _detail(409, "Il ritiro è disponibile durante un torneo attivo.")
            cfg = tournament["frozen_config"] or tournament["config"]
            entrants = Database.get_entrants(conn, tid)
            entrant = next((p for p in entrants if p["id"] == pid), None)
            if not entrant: _detail(404, "Partecipante non trovato.")
            if entrant["withdrawn"]: _detail(409, "Il partecipante risulta già ritirato.")
            matches = Database.get_matches(conn, tid)
            open_for_player = [m for m in matches if m.get("result") is None and pid in (m.get("p1"), m.get("p2"))]
            if cfg["structure"] == "league":
                effective_round = min((m["round"] for m in open_for_player), default=max((m["round"] for m in matches), default=0) + 1)
            else:
                latest_round = max((m["round"] for m in matches), default=0)
                latest_open = any(m.get("round") == latest_round and m.get("result") is None for m in matches)
                effective_round = latest_round if latest_round and latest_open else latest_round + 1
            conn.execute("INSERT INTO withdrawals(tournament_id,player_id,effective_round) VALUES(?,?,?)", (tid, pid, effective_round))
            conn.execute("UPDATE entrants SET withdrawn=1 WHERE tournament_id=? AND player_id=?", (tid, pid))
            for index, match in enumerate(matches):
                if match.get("round", 0) < effective_round or match.get("result") is not None or pid not in (match.get("p1"), match.get("p2")) or not match.get("p2"):
                    continue
                other = match["p2"] if match["p1"] == pid else match["p1"]
                outcome = "p1_forfeit" if match["p1"] == pid else "p2_forfeit"
                try:
                    matches[index] = engine.apply_result(cfg, match, {"result": outcome, "p1_games": 0, "p2_games": 0})
                except ValueError:
                    continue
                if cfg["structure"] != "league":
                    break
            if cfg["structure"] == "league":
                for index, match in enumerate(matches):
                    if match.get("round", 0) >= effective_round and match.get("result") is None and pid in (match.get("p1"), match.get("p2")) and match.get("p2"):
                        outcome = "p1_forfeit" if match["p1"] == pid else "p2_forfeit"
                        matches[index] = engine.apply_result(cfg, match, {"result": outcome, "p1_games": 0, "p2_games": 0})
            _persist_match_rows(conn, tid, matches)
            _bump(conn, tid)
            Database.audit(conn, tid, "player_withdrew", {"player_id": pid, "effective_round": effective_round})
            refreshed = Database.get_entrants(conn, tid)
            _advance_completed_round(conn, tournament, refreshed, matches)
            return {"entrant": next(p for p in refreshed if p["id"] == pid), "effective_round": effective_round, "matches": matches}

    @application.post("/api/admin/tournaments/{tid}/rollback")
    async def rollback(tid: str, request: Request, session=Depends(admin_write)):
        body = await _json(request); match_id = body.get("match_id"); confirm = body.get("confirm") is True
        if not isinstance(match_id, str): _detail(422, "Seleziona l'incontro da correggere.")
        with MUTATION_LOCK, db.transaction() as conn:
            tournament = _row_tournament(conn, tid)
            matches = Database.get_matches(conn, tid)
            target = next((m for m in matches if m["id"] == match_id), None)
            if not target: _detail(404, "Incontro non trovato.")
            affected_rounds = sorted({m["round"] for m in matches if m["round"] >= target["round"]})
            invalidated = [m for m in matches if m["round"] >= target["round"]]
            summary = {"affected_rounds": affected_rounds, "affected_results": sum(bool(m.get("result")) for m in invalidated), "match_ids": [m["id"] for m in invalidated]}
            if not confirm:
                _detail(409, "Conferma il rollback dei risultati e degli abbinamenti dipendenti.", requires_confirmation=True, **summary)
            cfg = tournament["frozen_config"] or tournament["config"]
            withdrawals = Database.get_withdrawals(conn, tid)
            conn.execute("DELETE FROM withdrawals WHERE tournament_id=? AND effective_round>=?", (tid, target["round"]))
            withdrawals = [row for row in withdrawals if row["effective_round"] < target["round"]]
            active_withdrawals = {row["player_id"]: row["effective_round"] for row in withdrawals}
            conn.execute("UPDATE entrants SET withdrawn=0 WHERE tournament_id=?", (tid,))
            for player_id in active_withdrawals:
                conn.execute("UPDATE entrants SET withdrawn=1 WHERE tournament_id=? AND player_id=?", (tid, player_id))
            if cfg["structure"] == "league":
                kept = []
                for match in matches:
                    if match["round"] >= target["round"] and match.get("result") is not None and match.get("result") != "bye":
                        match = {**match, "result": None, "p1_games": 0, "p2_games": 0,
                                 "p1_points": 0, "p2_points": 0, "p1_wins": 0, "p2_wins": 0,
                                 "p1_draws": 0, "p2_draws": 0, "p1_losses": 0, "p2_losses": 0}
                        match.pop("void", None)
                        match.pop("score_unknown", None)
                    if match["round"] >= target["round"] and match.get("result") is None and match.get("p2"):
                        left_out = active_withdrawals.get(match["p1"], 10**9) <= match["round"]
                        right_out = active_withdrawals.get(match["p2"], 10**9) <= match["round"]
                        if left_out ^ right_out:
                            match = {**match, "result": "void", "void": True}
                        elif left_out and right_out:
                            match = {**match, "result": "void", "p1_games": 0, "p2_games": 0,
                                     "p1_points": 0, "p2_points": 0, "p1_wins": 0, "p2_wins": 0,
                                     "p1_draws": 0, "p2_draws": 0, "p1_losses": 0, "p2_losses": 0}
                    kept.append(match)
            else:
                kept = [m for m in matches if m["round"] < target["round"]]
            for invalidated_match in invalidated:
                conn.execute("UPDATE result_proposals SET status='invalidated' WHERE tournament_id=? AND match_id=?", (tid, invalidated_match["id"]))
            _persist_match_rows(conn, tid, kept)
            conn.execute("UPDATE tournaments SET status='active',champion_id=NULL WHERE id=?", (tid,))
            Database.audit(conn, tid, "match_rollback", summary); _bump(conn, tid)
            return {"ok": True, "status": "active", "remaining_matches": kept, **summary}

    @application.post("/api/admin/tournaments/{tid}/reset")
    async def reset_tournament(tid: str, request: Request, session=Depends(admin_write)):
        body = await _json(request)
        if body.get("confirm") is not True: _detail(422, "Conferma esplicita il ripristino della bozza.")
        with MUTATION_LOCK, db.transaction() as conn:
            tournament = _row_tournament(conn, tid)
            matches = Database.get_matches(conn, tid)
            conn.execute("UPDATE result_proposals SET status='invalidated' WHERE tournament_id=?", (tid,))
            conn.execute("DELETE FROM matches WHERE tournament_id=?", (tid,))
            conn.execute("UPDATE entrants SET withdrawn=0 WHERE tournament_id=?", (tid,))
            conn.execute("DELETE FROM withdrawals WHERE tournament_id=?", (tid,))
            conn.execute("UPDATE tournaments SET status='draft',frozen_config_json=NULL,champion_id=NULL WHERE id=?", (tid,))
            Database.audit(conn, tid, "tournament_reset", {"rounds": sorted({m["round"] for m in matches}), "results": sum(bool(m.get("result")) for m in matches)})
            _bump(conn, tid)
            return Database.get_tournament(conn, tid)

    @application.post("/api/admin/tournaments/{tid}/archive")
    def archive_tournament(tid: str, session=Depends(admin_write)):
        with MUTATION_LOCK, db.transaction() as conn:
            tournament = _row_tournament(conn, tid)
            if tournament["status"] == "archived": _detail(409, "Il torneo è già archiviato.")
            conn.execute("UPDATE tournaments SET archived_from=status,status='archived',revision=revision+1 WHERE id=?", (tid,))
            Database.audit(conn, tid, "tournament_archived", {"previous_status": tournament["status"]})
            return Database.get_tournament(conn, tid)

    @application.post("/api/admin/tournaments/{tid}/reopen")
    def reopen_tournament(tid: str, session=Depends(admin_write)):
        with MUTATION_LOCK, db.transaction() as conn:
            tournament = _row_tournament(conn, tid)
            if tournament["status"] == "archived":
                status = tournament["archived_from"] or ("active" if tournament["frozen_config"] else "draft")
                conn.execute("UPDATE tournaments SET status=?,archived_from=NULL,revision=revision+1 WHERE id=?", (status, tid))
                Database.audit(conn, tid, "tournament_reopened", {"status": status})
            elif tournament["status"] == "completed":
                status = "active"
                conn.execute("UPDATE tournaments SET status='active',revision=revision+1 WHERE id=?", (tid,))
                Database.audit(conn, tid, "completed_tournament_reopened_for_edit", {"previous_champion_id": tournament["champion_id"]})
            else:
                _detail(409, "Riapri un torneo archiviato o concluso.")
            return Database.get_tournament(conn, tid)

    @application.get("/api/admin/tournaments/{tid}/audit")
    def audit_log(tid: str, session=Depends(admin_session)):
        with db.transaction() as conn:
            _row_tournament(conn, tid)
            rows = conn.execute("SELECT id,action,detail_json,created_at FROM audit WHERE tournament_id=? ORDER BY id", (tid,)).fetchall()
            return [{"id": row["id"], "action": row["action"], "detail": json.loads(row["detail_json"]), "created_at": row["created_at"]} for row in rows]

    @application.get("/api/admin/tournaments/{tid}/export.csv")
    def export_csv(tid: str, kind: str = "standings", session=Depends(admin_session)):
        with db.transaction() as conn:
            tournament = _row_tournament(conn, tid)
            entrants = Database.get_entrants(conn, tid)
            matches = Database.get_matches(conn, tid)
            cfg = tournament["frozen_config"] or tournament["config"]
            out = io.StringIO(newline="")
            writer = csv.writer(out, lineterminator="\r\n")
            by_id = {row["id"]: row for row in entrants}
            if kind == "entrants":
                writer.writerow(["seed", "giocatore", "ritirato"])
                for row in entrants: writer.writerow([row["seed"], safe_csv(row["name"]), "sì" if row["withdrawn"] else "no"])
            elif kind == "matches":
                writer.writerow(["turno", "tavolo", "giocatore 1", "giocatore 2", "risultato", "game 1", "game 2"])
                for match in matches: writer.writerow([match["round"], match.get("table"), safe_csv(by_id.get(match.get("p1"), {}).get("name", "")), safe_csv(by_id.get(match.get("p2"), {}).get("name", "")), match.get("result") or "in attesa", match.get("p1_games", 0), match.get("p2_games", 0)])
            elif kind == "standings":
                writer.writerow(["posizione", "seed", "giocatore", "punti", "vittorie", "patte", "sconfitte", "bye", "differenza game", "OMW"])
                for row in engine.calculate_standings(cfg, entrants, matches):
                    person = by_id[row["player_id"]]
                    writer.writerow([row["rank"], row["seed"], safe_csv(person["name"]), row["points"], row["wins"], row["draws"], row["losses"], row["byes"], row["game_diff"], f"{row['omw']:.4f}"])
            else:
                _detail(422, "Tipo di esportazione non valido. Usa entrants, matches o standings.")
            content = "\ufeff" + out.getvalue()
        return Response(content=content, media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="mana-arena-{kind}.csv"'})
