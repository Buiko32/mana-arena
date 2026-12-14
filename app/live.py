"""Short-lived spectator snapshots for the single Mana Arena server process."""
import hashlib
import json
import secrets
from dataclasses import dataclass
from datetime import datetime, timezone
from threading import Lock
from time import monotonic
from typing import Literal, get_args
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field, field_validator, model_validator

from .access import COOKIE
from .life import Member
from .service import _elo_inputs, global_elo_from_db
from .summoner_achievements import achievement_state
from .duel_odds import duel_strength, group_prediction, group_strength, historical_evidence, live_adjustment, prediction
from .live_bets import group_roster, public_market, settle_mana_bets, tournament_market

router = APIRouter()
LIVE_TIMEOUT = 90
SPECTATOR_TIMEOUT = 12
MAX_SPECTATOR_TABS = 512


class Side(BaseModel):
    members: list[Member] = Field(min_length=1, max_length=6)
    initial: int = Field(ge=1, le=999)
    life: int = Field(ge=-100000, le=100000)


class Snapshot(BaseModel):
    format: Literal["duel", "team", "ffa"]
    kind: Literal["friendly", "tournament"]
    sides: list[Side] = Field(min_length=2, max_length=5)
    tournament_id: str | None = Field(default=None, max_length=80)
    match_id: str | None = Field(default=None, max_length=100)

    @model_validator(mode="after")
    def check_sides(self):
        if self.format == "ffa" and len(self.sides) < 3:
            raise ValueError("Sono richiesti almeno tre giocatori.")
        if self.format != "ffa" and len(self.sides) != 2:
            raise ValueError("Sono richiesti due lati.")
        if self.kind == "tournament" and self.format != "duel":
            raise ValueError("Il torneo richiede un duello.")
        if self.format != "team" and any(len(side.members) != 1 for side in self.sides):
            raise ValueError("È richiesto un giocatore per lato.")
        ids = [member.id for side in self.sides for member in side.members if member.id]
        if len(set(ids)) != len(ids):
            raise ValueError("I profili devono essere distinti.")
        return self


def estimate(snapshot, strength):
    if strength is None:
        return None
    if snapshot.format != "duel":
        return group_prediction(snapshot.format, snapshot.sides, strength)
    a, b = snapshot.sides
    return prediction(strength + live_adjustment(a.initial, a.life, b.initial, b.life))


@dataclass
class Entry:
    owner: str
    snapshot: Snapshot
    strength: float | tuple[float, ...] | None
    expires: float
    bettor_eligible: bool = False
    support_market: str | None = None
    support_after: int = 0


class LiveGames:
    def __init__(self):
        self.lock = Lock()
        self.entries = {}
        self.spectators = {}

    def prune(self):
        now = monotonic()
        for key in [key for key, entry in self.entries.items() if entry.expires <= now]:
            del self.entries[key]
        for token in [token for token, (expires, _) in self.spectators.items() if expires <= now]:
            del self.spectators[token]

    def watch(self, request):
        # Ephemeral per-tab identifier, never persisted or linked to an account.
        token = request.headers.get("X-Mana-Spectator", "")
        view = request.headers.get("X-Mana-Live-View", "")
        if not token or len(token) != 36:
            return
        try:
            token = UUID(token)
            target = "all" if view == "all" else UUID(view)
        except (ValueError, AttributeError):
            return
        if target != "all" and target not in self.entries:
            self.spectators.pop(token, None)
            return
        if token in self.spectators or len(self.spectators) < MAX_SPECTATOR_TABS:
            self.spectators[token] = (monotonic() + SPECTATOR_TIMEOUT, target)

    def audience(self, key):
        return sum(target in ("all", key) for _, target in self.spectators.values())


def publisher(request):
    if request.headers.get("X-Mana-Live") != "1":
        raise HTTPException(403)
    return request.cookies[COOKIE]


@router.get("/api/public/live")
def live_games(request: Request, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    live = request.app.state.live_games
    with live.lock:
        live.prune()
        live.watch(request)
        games = [
            {"id": key, **entry.snapshot.model_dump(),
             "prediction": estimate(entry.snapshot, entry.strength), "spectators": live.audience(key)}
            for key, entry in live.entries.items()
        ]
    tournament_games = [game for game in games if game["kind"] == "tournament"
                        and game["tournament_id"] and game["match_id"]]
    if tournament_games:
        with request.app.state.db.transaction() as conn:
            for game in tournament_games:
                match = tournament_market(conn, game["tournament_id"], game["match_id"])
                if match:
                    game.update(tournament_name=match["tournament_name"], round=match["round"])
    return games


@router.put("/api/life/live/{game_id}", status_code=204)
def update_live(game_id: UUID, snapshot: Snapshot, request: Request):
    owner = publisher(request)
    live = request.app.state.live_games
    with live.lock:
        live.prune()
        entry = live.entries.get(game_id)
        if entry and entry.owner != owner:
            raise HTTPException(404)
        if not entry and len(live.entries) >= 128:
            raise HTTPException(429)
        sides = [[member.id for member in side.members] for side in snapshot.sides]
        ids = [pid for side in sides for pid in side]
        registered = all(ids) and all(len(side) <= 3 for side in sides)
        roster = group_roster(snapshot.format, sides) if registered and snapshot.format != "duel" else None
        with request.app.state.db.transaction() as conn:
            existing = conn.execute("SELECT p1,p2,group_roster FROM mana_bets WHERE market=? LIMIT 1",
                                    (f"live:{game_id}",)).fetchone()
            if existing:
                if existing["group_roster"]:
                    same_roster = roster == existing["group_roster"]
                else:
                    same_roster = snapshot.format == "duel" and set(ids) == {existing["p1"], existing["p2"]}
                if snapshot.kind != "friendly" or not same_roster:
                    raise HTTPException(409, "I giocatori della partita non possono cambiare.")
            if not registered:
                strength = None
            elif entry and (entry.snapshot.format, entry.snapshot.kind,
                            [[m.id for m in side.members] for side in entry.snapshot.sides]) == (
                                snapshot.format, snapshot.kind, sides):
                strength = entry.strength
            else:
                evidence = historical_evidence(*_elo_inputs(conn))
                strength = duel_strength(ids, evidence) if snapshot.format == "duel" else group_strength(sides, evidence)
            eligible = False
            support_market = None
            support_after = 0
            if strength is not None:
                session = viewer_session(conn, request)
                eligible = bool(session and session["player_id"] in ids)
                if eligible and snapshot.kind == "tournament" and snapshot.match_id and snapshot.tournament_id:
                    match = tournament_market(conn, snapshot.tournament_id, snapshot.match_id)
                    if match and market_open(match) and set(ids) == {match.get("p1"), match.get("p2")}:
                        conn.execute("INSERT OR IGNORE INTO live_tournament_markets VALUES (?,?)",
                                     (snapshot.match_id, str(game_id)))
                        binding = conn.execute("SELECT session_id FROM live_tournament_markets WHERE match_id=?",
                                               (snapshot.match_id,)).fetchone()
                        if binding and binding["session_id"] == str(game_id):
                            support_market = tournament_market_id(snapshot.tournament_id, snapshot.match_id)
                elif eligible and snapshot.kind == "friendly":
                    support_market = f"live:{game_id}"
                if support_market:
                    if entry and entry.support_market == support_market:
                        support_after = entry.support_after
                    else:
                        support_after = conn.execute("SELECT COALESCE(MAX(id),0) FROM mana_bets WHERE market=?",
                                                     (support_market,)).fetchone()[0]
        live.entries[game_id] = Entry(owner, snapshot, strength, monotonic() + LIVE_TIMEOUT, eligible,
                                     support_market, support_after)
    return Response(status_code=204)


@router.get("/api/life/live/{game_id}/support")
def live_support(game_id: UUID, request: Request, response: Response, after: int | None = None):
    """Only the scorekeeper reads new bets for its own active game."""
    response.headers["Cache-Control"] = "private, no-store"
    owner = publisher(request)
    live = request.app.state.live_games
    with live.lock:
        live.prune()
        entry = live.entries.get(game_id)
        if not entry or entry.owner != owner:
            raise HTTPException(404)
        market = entry.support_market
        baseline = entry.support_after
        ids = {member.id for side in entry.snapshot.sides for member in side.members}
    if not market:
        return {"cursor": None, "events": []}
    cursor = max(baseline, after or 0)
    with request.app.state.db.transaction() as conn:
        rows = conn.execute("""
            SELECT b.id, b.selection, b.amount, p.name
            FROM mana_bets b LEFT JOIN players p ON p.id=b.bettor
            WHERE b.market=? AND b.id>? AND b.status!='refunded'
            ORDER BY b.id
        """, (market, cursor)).fetchall()
    return {"cursor": rows[-1]["id"] if rows else cursor,
            "events": [{"player": row["selection"], "name": row["name"], "amount": row["amount"], "count": 1}
                       for row in rows if row["selection"] in ids]}


@router.delete("/api/life/live/{game_id}", status_code=204)
def stop_live(game_id: UUID, request: Request, cancel: bool = False):
    owner = publisher(request)
    live = request.app.state.live_games
    with live.lock:
        entry = live.entries.get(game_id)
        if entry and entry.owner != owner:
            raise HTTPException(404)
        if cancel and entry and entry.bettor_eligible:
            snapshot = entry.snapshot
            market = (tournament_market_id(snapshot.tournament_id, snapshot.match_id)
                      if snapshot.kind == "tournament" else f"live:{game_id}")
            with request.app.state.db.transaction() as conn:
                session = viewer_session(conn, request)
                if session and session["player_id"] in [member.id for side in snapshot.sides for member in side.members]:
                    settle_mana_bets(conn)
                    if snapshot.kind == "tournament":
                        removed = conn.execute("DELETE FROM live_tournament_markets WHERE match_id=? AND session_id=?",
                                               (snapshot.match_id, str(game_id))).rowcount
                        if not removed:
                            live.entries.pop(game_id, None)
                            return Response(status_code=204)
                    conn.execute("UPDATE mana_bets SET status='refunded' WHERE market=? AND status='pending'", (market,))
        live.entries.pop(game_id, None)
    return Response(status_code=204)


def viewer_session(conn, request):
    token = request.cookies.get("mana_player_session", "")
    return conn.execute("""
        SELECT s.player_id, s.csrf FROM player_sessions s JOIN players p ON p.id=s.player_id
        WHERE s.token_hash=? AND s.expires_at>strftime('%s','now') AND p.active=1
    """, (hashlib.sha256(token.encode()).hexdigest(),)).fetchone()


def tournament_market_id(tournament, match):
    return f"tournament:{tournament}:{match}"


def market_open(match):
    return match["status"] == "active" and not any(match.get(flag) for flag in ("result", "void", "bye"))


def market_for_entry(conn, key, entry, viewer, ranking):
    if not entry.bettor_eligible:
        return None
    snapshot = entry.snapshot
    groups = [sorted(member.id for member in side.members) for side in snapshot.sides]
    ids = [side[0] for side in groups]
    probabilities = estimate(snapshot, entry.strength)
    if not probabilities or any(pid not in ranking for side in groups for pid in side):
        return None
    if snapshot.kind == "tournament":
        if not snapshot.tournament_id or not snapshot.match_id:
            return None
        match = tournament_market(conn, snapshot.tournament_id, snapshot.match_id)
        binding = conn.execute("SELECT session_id FROM live_tournament_markets WHERE match_id=?",
                               (snapshot.match_id,)).fetchone()
        if not match or not market_open(match) or not binding or binding["session_id"] != str(key):
            return None
        ordered = [match.get("p1"), match.get("p2")]
        if set(ordered) != set(ids):
            return None
        if ordered != ids:
            probabilities = probabilities[::-1]
        market_id = tournament_market_id(snapshot.tournament_id, snapshot.match_id)
        market = public_market(conn, market_id, ordered, probabilities, viewer)
    else:
        market = public_market(conn, f"live:{key}", ids, probabilities, viewer,
                               maximum=9000 if snapshot.format == "ffa" else 300)
        if snapshot.format != "duel":
            market["participant"] = any(viewer in group for group in groups)
            market["names"] = [" + ".join(ranking[pid]["name"] for pid in group) for group in groups]
            market["format"] = snapshot.format
        if conn.execute("SELECT 1 FROM life_result_links WHERE session_id=?", (str(key),)).fetchone():
            return None
    alive = sum(side.life > 0 for side in snapshot.sides)
    market["betting_open"] = alive >= 2
    return market


@router.get("/api/public/live-markets")
def live_markets(request: Request, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    live = request.app.state.live_games
    with live.lock:
        live.prune()
        entries = list(live.entries.items())
    with request.app.state.db.transaction() as conn:
        session = viewer_session(conn, request)
        viewer = session["player_id"] if session else None
        ranking = {row["id"]: row for row in global_elo_from_db(conn, include_movement=True)}
        active = {}
        for key, entry in entries:
            market = market_for_entry(conn, key, entry, viewer, ranking)
            if market:
                active[str(key)] = market
        started = {row["match_id"] for row in conn.execute("SELECT match_id FROM live_tournament_markets")}
        scheduled = []
        evidence = historical_evidence(*_elo_inputs(conn))
        for row in conn.execute("""
            SELECT m.id, m.tournament_id, m.round_no, m.data_json, t.config_json FROM matches m
            JOIN tournaments t ON t.id=m.tournament_id WHERE t.status='active'
            ORDER BY t.created_at, m.round_no, m.table_no
        """):
            match = json.loads(row["data_json"])
            ids = [match.get("p1"), match.get("p2")]
            if match.get("result") or match.get("void") or match.get("bye") or len(set(ids)) != 2 or any(pid not in ranking for pid in ids):
                continue
            market_id = tournament_market_id(row["tournament_id"], row["id"])
            if row["id"] in started:
                continue
            market = public_market(conn, market_id, ids, prediction(duel_strength(ids, evidence)), viewer)
            market["tournament_name"] = json.loads(row["config_json"])["name"]
            market["round"] = row["round_no"]
            market["title"] = f'{market["tournament_name"]} · Turno {market["round"]}'
            market["names"] = [ranking[pid]["name"] for pid in ids]
            scheduled.append(market)
        tickets = [dict(row) for row in conn.execute("""
            WITH ticket_ids AS (
                SELECT id FROM mana_bets WHERE bettor=? AND status='pending'
                UNION ALL
                SELECT id FROM (
                    SELECT id FROM mana_bets
                    WHERE bettor=? AND status!='pending' ORDER BY id DESC LIMIT 20
                )
            )
            SELECT b.market, b.selection, b.amount, b.multiplier, b.status, b.created_at,
                   p.name, opponent.name AS opponent_name, b.group_roster,
                   json_extract(t.config_json, '$.name') AS tournament_name
            FROM ticket_ids ids JOIN mana_bets b ON b.id=ids.id
            LEFT JOIN players p ON p.id=b.selection
            LEFT JOIN players opponent ON opponent.id=CASE WHEN b.selection=b.p1 THEN b.p2 ELSE b.p1 END
            LEFT JOIN tournaments t ON t.id=b.tournament_id
            ORDER BY b.id DESC
        """, (viewer, viewer))]
        for ticket in tickets:
            roster = ticket.pop("group_roster")
            if roster:
                ticket["format"], groups = json.loads(roster)
                group = next(group for group in groups if ticket["selection"] in group)
                ticket["name"] = " + ".join(ranking.get(pid, {}).get("name", "Giocatore") for pid in group)
                ticket["opponent_name"] = None
        summoners = {row["player_id"]: {"player_id": row["player_id"], **summoner_profile(row, row["name"])}
                     for row in conn.execute("""
            SELECT s.player_id, p.name, s.archetype, s.theme, s.frame, s.hair, s.eyes, s.robe, s.scarf
            FROM player_summoners s JOIN players p ON p.id=s.player_id WHERE p.active=1
        """)}
        return {"active": active, "scheduled": scheduled, "tickets": tickets, "summoners": summoners,
                "viewer": {"id": viewer, "balance": ranking[viewer]["mana_fragments"], "csrf": session["csrf"]}
                if viewer in ranking else None}


class SummonerSettings(BaseModel):
    archetype: Literal["custom"] = "custom"
    theme: Literal["viola", "turchese", "rosso", "oro", "verde", "nero"] = "viola"
    frame: Literal["none", "ember", "frost", "grove", "void"] = "none"
    hair: Literal["none", "short", "long", "ponytail", "wild", "waves", "high", "crown", "curly", "braided"] = "short"
    eyes: Literal["natural", "violet", "cyan", "green", "gold", "red"] = "natural"
    robe: Literal["none", "arcane", "crimson", "forest", "lunar", "solar"] = "arcane"
    scarf: Literal["none", "violet", "cyan"] = "none"

    @field_validator("archetype", mode="before")
    @classmethod
    def use_modular_portrait(cls, value):
        if value in ("arcano", "custode", "ombra", "elementale", "arcano-m", "custode-m", "arcano-f", "elementale-f"):
            return "custom"
        return value

    @field_validator("frame", mode="before")
    @classmethod
    def use_common_frame(cls, value):
        if value in ("oro", "argento", "ossidiana"):
            return "none"
        return value


def summoner_profile(saved, name):
    settings = SummonerSettings.model_validate(dict(saved)) if saved else SummonerSettings()
    return {"name": name, **settings.model_dump()}


def load_summoner(conn, player_id, name):
    saved = conn.execute(
        "SELECT archetype,theme,frame,hair,eyes,robe,scarf FROM player_summoners WHERE player_id=?",
        (player_id,),
    ).fetchone()
    return summoner_profile(saved, name)


# Temporary open wardrobe. Earned achievements remain independent.
OPEN_WARDROBE = True


def wardrobe_options(conn, player_id):
    options = achievement_state(conn, player_id)['options']
    if OPEN_WARDROBE:
        for group, variants in options.items():
            for value in get_args(SummonerSettings.model_fields[group].annotation):
                variants.setdefault(value, {})['available'] = True
    return options


@router.get("/api/player/summoner")
def current_summoner(request: Request, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    with request.app.state.db.transaction() as conn:
        session = viewer_session(conn, request)
        if not session:
            return {"viewer": None}
        pid = session["player_id"]
        player = conn.execute("SELECT name FROM players WHERE id=?", (pid,)).fetchone()
        ranking = {row["id"]: row for row in global_elo_from_db(conn, include_movement=True)}
        return {"viewer": {"id": pid, "name": player["name"], "csrf": session["csrf"],
                           "balance": ranking.get(pid, {}).get("mana_fragments", 0)},
                "summoner": load_summoner(conn, pid, player["name"]),
                "options": wardrobe_options(conn, pid)}


@router.put("/api/player/summoner")
def save_summoner(settings: SummonerSettings, request: Request):
    with request.app.state.db.transaction() as conn:
        session = viewer_session(conn, request)
        if not session or not secrets.compare_digest(request.headers.get("X-Player-CSRF", ""), session["csrf"]):
            raise HTTPException(403, "Accedi per personalizzare il tuo evocatore.")
        values = settings.model_dump()
        options = wardrobe_options(conn, session['player_id'])
        if any(not variants.get(values[group], {}).get('available') for group, variants in options.items()):
            raise HTTPException(403, "Completa il traguardo per usare questa personalizzazione.")
        values["name"] = conn.execute("SELECT name FROM players WHERE id=?", (session["player_id"],)).fetchone()["name"]
        conn.execute("""
            INSERT INTO player_summoners(player_id,name,archetype,theme,frame,hair,eyes,robe,scarf)
            VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(player_id) DO UPDATE SET
            name=excluded.name,archetype=excluded.archetype,theme=excluded.theme,frame=excluded.frame,
            hair=excluded.hair,eyes=excluded.eyes,robe=excluded.robe,scarf=excluded.scarf
        """, (session["player_id"], *(values[key] for key in ("name", "archetype", "theme", "frame", "hair", "eyes", "robe", "scarf"))))
        return values


class BetRequest(BaseModel):
    market: str = Field(max_length=220)
    selection: str = Field(max_length=100)
    amount: int = Field(strict=True, ge=5, multiple_of=5)
    multiplier: int = Field(strict=True, ge=105, le=9000)


@router.post("/api/player/live-bets", status_code=201)
def place_bet(bet: BetRequest, request: Request):
    live = request.app.state.live_games
    with live.lock, request.app.state.db.transaction() as conn:
        session = viewer_session(conn, request)
        if not session or not secrets.compare_digest(request.headers.get("X-Player-CSRF", ""), session["csrf"]):
            raise HTTPException(403, "Accedi per puntare.")
        player = session["player_id"]
        live.prune()
        ranking = {row["id"]: row for row in global_elo_from_db(conn, include_movement=True)}
        market = None
        roster = None
        parts = bet.market.split(":")
        if len(parts) == 3 and parts[0] == "tournament":
            _, tournament_id, match_id = parts
            match = tournament_market(conn, tournament_id, match_id)
            ids = [match.get("p1"), match.get("p2")] if match else []
            if match and market_open(match) and len(set(ids)) == 2 and all(pid in ranking for pid in ids):
                binding = conn.execute("SELECT session_id FROM live_tournament_markets WHERE match_id=?", (match_id,)).fetchone()
                if binding:
                    key = UUID(binding["session_id"])
                    entry = live.entries.get(key)
                    if entry and (entry.snapshot.tournament_id, entry.snapshot.match_id) == (tournament_id, match_id):
                        market = market_for_entry(conn, key, entry, player, ranking)
                else:
                    market = public_market(conn, bet.market, ids, prediction(duel_strength(ids, historical_evidence(*_elo_inputs(conn)))), player)
        elif len(parts) == 2 and parts[0] == "live":
            _, match_id = parts
            tournament_id = None
            try:
                key = UUID(match_id)
            except ValueError:
                raise HTTPException(404, "Partita non disponibile.") from None
            entry = live.entries.get(key)
            if entry and entry.snapshot.kind == "friendly":
                market = market_for_entry(conn, key, entry, player, ranking)
                if market and entry.snapshot.format != "duel":
                    roster = group_roster(entry.snapshot.format,
                                          [[m.id for m in side.members] for side in entry.snapshot.sides])
        if not market or not market.get("betting_open", True):
            raise HTTPException(409, "Le puntate per questa partita sono chiuse.")
        if market["participant"]:
            raise HTTPException(403, "Non puoi puntare sulla tua partita.")
        if market["own"]:
            raise HTTPException(409, "Hai già puntato su questa partita.")
        if bet.selection not in market["players"]:
            raise HTTPException(422, "Seleziona un giocatore della partita.")
        multiplier = market["quotes"][market["players"].index(bet.selection)]
        if multiplier is None:
            raise HTTPException(409, "Questo giocatore è fuori partita.")
        if bet.multiplier != multiplier:
            raise HTTPException(409, "La quota è cambiata. Controllala e conferma di nuovo.")
        if bet.amount > ranking[player]["mana_fragments"]:
            raise HTTPException(409, "Saldo Frammenti Mana insufficiente.")
        conn.execute("""
            INSERT INTO mana_bets(market,match_id,tournament_id,p1,p2,bettor,selection,amount,multiplier,created_at,group_roster)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)
        """, (bet.market, match_id, tournament_id, *market["players"][:2], player, bet.selection,
              bet.amount, multiplier, int(datetime.now(timezone.utc).timestamp()), roster))
        return {"amount": bet.amount, "multiplier": multiplier, "return": bet.amount * multiplier // 100}
