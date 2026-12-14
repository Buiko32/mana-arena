"""Emporium release, private enrollment and one-use permissions."""
import hashlib
import hmac
import json
import secrets
import time
from uuid import UUID

from fastapi import Depends, HTTPException, Request
from fastapi.responses import JSONResponse, HTMLResponse
from pydantic import BaseModel, Field

from .access import COOKIE
from .live import viewer_session
from .routes_pages import render_page


def enabled(conn):
    return bool(conn.execute("SELECT enabled FROM shop_release WHERE id=1").fetchone()[0])


def check_open(conn):
    if not enabled(conn):
        raise HTTPException(403, 'Emporio chiuso.')


def device(request):
    # The normal player selector alone is not proof of ownership.
    raw = request.cookies.get(COOKIE,'') + ':' + request.cookies.get('mana_player_session','')
    return hashlib.sha256(raw.encode()).hexdigest()


def fingerprint(key, number):
    # The same opaque value across profiles lets SQLite enforce exclusivity.
    return hmac.new(key, f'shop-partner-v2:{number}'.encode(), hashlib.sha256).hexdigest()


def migrate_partners(conn, key):
    """Upgrade per-profile HMACs. Keep the oldest registration for each number."""
    valid = {fingerprint(key, n) for n in range(1, 152)}
    rows = conn.execute("SELECT player,choice FROM shop_partners WHERE choice IS NOT NULL ORDER BY rowid").fetchall()
    claimed = {value for _, value in rows if value in valid}
    for pid, saved in rows:
        if saved in valid:
            continue
        for n in range(1, 152):
            old = hmac.new(key, f'shop-partner:{pid}:{n}'.encode(), hashlib.sha256).hexdigest()
            if secrets.compare_digest(old, saved):
                value = fingerprint(key, n)
                if value in claimed:
                    conn.execute('DELETE FROM shop_permissions WHERE player=?', (pid,))
                    conn.execute('DELETE FROM shop_partners WHERE player=?', (pid,))
                else:
                    conn.execute('UPDATE shop_partners SET choice=? WHERE player=?', (value, pid))
                    claimed.add(value)
                break


def available_numbers(conn, key):
    claimed = {row[0] for row in conn.execute('SELECT choice FROM shop_partners WHERE choice IS NOT NULL')}
    return [n for n in range(1, 152) if fingerprint(key, n) not in claimed]


def trusted(conn, request, pid):
    return bool(conn.execute('SELECT 1 FROM shop_partners WHERE player=? AND device=? AND choice IS NOT NULL',
                             (pid,device(request))).fetchone())


def permitted(conn, request, session, pid, ticket, game=''):
    if not game and pid == session['player_id'] and trusted(conn,request,pid):
        return True
    if not ticket:
        return False
    return bool(conn.execute("""SELECT 1 FROM shop_permissions
        WHERE ticket=? AND player=? AND device=? AND game=? AND expires>?""",
        (ticket,pid,device(request),game,time.time())).fetchone())


class Release(BaseModel):
    enabled: bool


class Pick(BaseModel):
    number: int = Field(ge=1,le=151)


class AuthorizationTarget(BaseModel):
    player: str
    game: UUID | None = None


class Authorization(AuthorizationTarget, Pick):
    pass


def saved_number(key, saved):
    for number in range(1, 152):
        if secrets.compare_digest(saved, fingerprint(key, number)):
            return number
    raise HTTPException(409, 'Chiedi il ripristino a chi organizza.')


def authorization_state(conn, session, body):
    check_open(conn)
    if not body.game and session['player_id'] != body.player:
        raise HTTPException(403, 'Il profilo attivo è cambiato.')
    row = conn.execute('SELECT choice,attempts,until FROM shop_partners WHERE player=?', (body.player,)).fetchone()
    if not row or not row['choice']:
        raise HTTPException(409, 'Prima scegli il tuo Pokémon nell’Emporio.')
    attempts = row['attempts'] if time.time() < row['until'] else 0
    if attempts >= 2:
        raise HTTPException(429, 'Troppi tentativi. Riprova tra qualche minuto.')
    return row['choice'], attempts


def register_access(app,db,player_write,admin_session,admin_write,stock):
    @app.get('/api/admin/shop')
    def settings(session=Depends(admin_session)):
        with db.transaction() as conn:
            enrolled = conn.execute("""SELECT p.id,p.name FROM players p JOIN shop_partners s
                ON p.id=s.player WHERE s.choice IS NOT NULL ORDER BY p.name""")
            return dict(enabled=enabled(conn),items=stock(conn),players=[dict(p) for p in enrolled])

    @app.put('/api/admin/shop/release')
    def release(body: Release,session=Depends(admin_write)):
        with db.transaction() as conn:
            conn.execute('UPDATE shop_release SET enabled=? WHERE id=1',(body.enabled,))
            if not body.enabled:
                conn.execute('DELETE FROM shop_permissions')
            return {'enabled':enabled(conn)}

    @app.delete('/api/admin/shop/partner/{pid}')
    def reset(pid: str,session=Depends(admin_write)):
        with db.transaction() as conn:
            conn.execute('DELETE FROM shop_permissions WHERE player=?',(pid,))
            conn.execute('DELETE FROM shop_partners WHERE player=?',(pid,))
        return True

    @app.get('/organizza/prova/{page}',response_class=HTMLResponse)
    def preview(page: str,session=Depends(admin_session)):
        if page not in ('benvenuto','emporio','dadi','live'):
            raise HTTPException(404)
        return render_page('shop-preview.html')[0].replace('__CATALOG__', json.dumps(stock()))

    @app.get('/api/shop/status')
    def status(request: Request):
        with db.transaction() as conn:
            if not enabled(conn):
                return {'enabled':False}
            viewer=viewer_session(conn,request)
            if not viewer:
                return {'enabled':True}
            pid=viewer['player_id']
            row=conn.execute('SELECT choice FROM shop_partners WHERE player=?',(pid,)).fetchone()
            return dict(enabled=True,player=pid,name=conn.execute('SELECT name FROM players WHERE id=?',(pid,)).fetchone()[0],
                        enrolled=bool(row and row[0]),trusted=trusted(conn,request,pid),csrf=viewer['csrf'])

    @app.post('/api/shop/choices')
    def choices(session=Depends(player_write)):
        with db.transaction() as conn:
            check_open(conn)
            pid=session['player_id']
            row=conn.execute('SELECT offer,choice FROM shop_partners WHERE player=?',(pid,)).fetchone()
            if row and row['choice']:
                raise HTTPException(409,'Hai già scelto il tuo Pokémon.')
            free = available_numbers(conn, app.state.auth.secret)
            if not free:
                raise HTTPException(409, 'Tutti i Pokémon sono già assegnati.')
            previous = json.loads(row['offer']) if row else []
            offer = [n for n in previous if n in free]
            pool = [n for n in free if n not in offer]
            offer.extend(secrets.SystemRandom().sample(pool, min(3-len(offer),len(pool))))
            if previous != offer:
                conn.execute("""INSERT INTO shop_partners(player,offer) VALUES(?,?)
                                ON CONFLICT(player) DO UPDATE SET offer=excluded.offer""",
                             (pid,json.dumps(offer)))
            return offer

    @app.post('/api/shop/choose')
    def choose(body: Pick,request: Request,session=Depends(player_write)):
        with db.transaction() as conn:
            check_open(conn)
            pid=session['player_id']
            row=conn.execute('SELECT offer FROM shop_partners WHERE player=? AND choice IS NULL',(pid,)).fetchone()
            if not row or body.number not in json.loads(row[0]):
                raise HTTPException(409,'Scelta non disponibile.')
            # BEGIN IMMEDIATE serializes two confirmations from overlapping offers.
            choice = fingerprint(app.state.auth.secret, body.number)
            if conn.execute('SELECT 1 FROM shop_partners WHERE choice=?', (choice,)).fetchone():
                raise HTTPException(409, 'Questo Pokémon è già stato scelto. Scegline un altro.')
            conn.execute('UPDATE shop_partners SET choice=?,device=?,offer=NULL WHERE player=?',
                         (choice,device(request),pid))
        return True

    @app.post('/api/shop/reminder')
    def reminder(request: Request,session=Depends(player_write)):
        with db.transaction() as conn:
            check_open(conn)
            pid=session['player_id']
            if not trusted(conn,request,pid):
                raise HTTPException(403,'Usa la sessione originale o chiedi il ripristino a chi organizza.')
            saved=conn.execute('SELECT choice FROM shop_partners WHERE player=?',(pid,)).fetchone()[0]
            return saved_number(app.state.auth.secret, saved)

    @app.post('/api/shop/challenge')
    def challenge(body: AuthorizationTarget, session=Depends(player_write)):
        with db.transaction() as conn:
            saved, _ = authorization_state(conn, session, body)
        key = app.state.auth.secret
        answer = saved_number(key, saved)
        # Keep decoys stable across devices and games so reopening cannot isolate the answer.
        seed = hmac.digest(key, f'shop-challenge:{body.player}'.encode(), 'sha256')
        others = [n for n in range(1, 152) if n != answer]
        others.sort(key=lambda n: hmac.digest(seed, bytes([n]), 'sha256'))
        options = [answer, *others[:2]]
        secrets.SystemRandom().shuffle(options)
        return options

    @app.post('/api/shop/authorize')
    def authorize(body: Authorization,request: Request,session=Depends(player_write)):
        with db.transaction() as conn:
            saved, attempts = authorization_state(conn, session, body)
            pid = body.player
            now = int(time.time())
            if not secrets.compare_digest(saved,fingerprint(app.state.auth.secret,body.number)):
                conn.execute('UPDATE shop_partners SET attempts=?,until=? WHERE player=?',(attempts+1,now+600,pid))
                # Return a response so the failed attempt commits.
                return JSONResponse({'detail':'Pokémon errato. Nessun bonus utilizzato.'},status_code=403)
            conn.execute('UPDATE shop_partners SET attempts=0 WHERE player=?',(pid,))
            ticket=secrets.token_urlsafe(24)
            conn.execute('DELETE FROM shop_permissions WHERE expires<=?',(now,))
            conn.execute('INSERT INTO shop_permissions VALUES (?,?,?,?,?)',
                         (ticket,pid,device(request),str(body.game or ''),now+600))
            return {'ticket':ticket}
