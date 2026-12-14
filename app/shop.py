"""Global weekly stock and personal, durable consumables."""
import json
import secrets
import time
from datetime import datetime, timedelta
from uuid import UUID

from fastapi import Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from .live import viewer_session
from .shop_access import check_open, permitted, register_access, trusted
from .service import global_elo_from_db, player_statistics
from .weekly_missions import CATALOG, ROME, monday

# category, name, effect, price, weekly stock, personal purchase cap
CATALOGUE = {
    'reroll': ('Destino', 'Seconda occasione', 'Ritira e accetta il nuovo risultato.', 15, 10, 5),
    'plus': ('Destino', 'Benedizione della fortuna', '+2 al tiro, fino a 20.', 20, 8, 3),
    'floor': ('Destino', 'Destino protetto', 'Porta un tiro inferiore a 8 a 8.', 15, 6, 5),
    'double': ('Destino', 'Doppio destino', 'Lancia un altro dado e tieni il migliore.', 30, 4, 2),
    'triple': ('Destino', 'Triplice destino', 'Lancia altri due dadi e tieni il migliore.', 50, 2, 1),
    'win5': ('Gloria', 'Gloria', 'Se guadagni Elo, ottieni 5 punti in più.', 30, 3, 2),
    'shield5': ('Gloria', "Scudo dell’onore", 'Se perdi Elo, recuperi fino a 5 punti senza superare il punteggio iniziale.', 25, 3, 2),
    'risk': ('Gloria', 'Patto del rischio', 'Se guadagni Elo, ottieni 10 punti in più. Se ne perdi, perdi altri 5 punti.', 20, 2, 2),
    'swap': ('Missioni', 'Riscrivi il destino', 'Sostituisci una missione incompleta con una di pari valore.', 10, 10, 5),
    'extra': ('Missioni', 'Missione extra', 'Gioca altre 5 partite questa settimana per 25 frammenti.', 15, 5, 3),
    'carry': ('Missioni', 'Memoria arcana', 'Continua una missione incompleta la prossima settimana.', 15, 4, 3),
    'step': ('Missioni', 'Passo avanti', '+1 progresso a una missione numerica ordinaria.', 20, 5, 3),
    'pact': ('Missioni', 'Patto dell’avventuriero', 'Vinci altre 7 partite questa settimana per 50 frammenti.', 25, 3, 1),
}


# Keep previously purchased items usable without restocking them.
RETIRED_ELO = {
    'win10': ('Gloria maggiore', '+10 Elo su una variazione positiva.'),
    'shield10': ('Scudo superiore', 'Proteggi fino a 10 Elo persi.'),
    'balance': ('Equilibrio arcano', '+5 Elo in salita o proteggi fino a 5 in discesa.'),
    'immune': ('Protezione assoluta', 'Annulla la perdita Elo.'),
}


def category_of(key):
    return 'Gloria' if key in RETIRED_ELO else CATALOGUE[key][0]


def week():
    return monday(datetime.now(ROME).date()).isoformat()


def require(condition, message):
    if not condition:
        raise HTTPException(409, message)


def stock(conn=None):
    if conn is None:
        quantities, sold = {}, {}
    else:
        quantities = dict(conn.execute('SELECT item,quantity FROM shop_stock'))
        sold = dict(conn.execute("SELECT item,count(*) FROM shop_events WHERE week=? AND action='buy' GROUP BY item", (week(),)))
    return {k: {'group': {'Destino':'Dadi','Gloria':'Elo'}.get(g,g), 'name': n, 'effect': e, 'price': p, 'limit': cap,
                'total': quantities.get(k, q), 'left': max(0, quantities.get(k, q)-sold.get(k, 0))}
            for k, (g,n,e,p,q,cap) in CATALOGUE.items()}


def inventory(conn, pid):
    rows = conn.execute("""SELECT item,sum(CASE WHEN action='buy' THEN 1 ELSE -1 END),
        sum(action='buy' AND week=?) FROM shop_events WHERE player=? GROUP BY item""", (week(),pid))
    return {k: (qty, bought) for k,qty,bought in rows}


def ranking(conn):
    return {row['id']: (i, row['mana_fragments'], row['name']) for i,row in
            enumerate(global_elo_from_db(conn, include_movement=True), 1)}


class Purchase(BaseModel):
    item: str
    target: str = ''
    ticket: str = ''


class Table(BaseModel):
    game: UUID
    players: list[str] = Field(min_length=2, max_length=10)
    owners: dict[str,str] = {}
    tickets: dict[str,str] = {}
    choices: dict[str,list[str]] = {}


def mission(conn, pid, item, target):
    require(category_of(item) == 'Missioni', 'Usa questo oggetto nel Segnavita.')
    stats = player_statistics(conn, pid, shop_progress=True)
    base = {m['key']:m for m in stats['weekly_missions'] if not m.get('extra') and m['key'] != 'platinum'}
    data = {}
    if item in ('extra','pact'):
        progress = stats['progress']
        data['start'] = progress.matches if item == 'extra' else progress.wins
    else:
        require(target in base and not base[target]['completed'], 'Missione non disponibile.')
        data['target'] = target
        m = base[target]
        if item == 'step':
            require(m['target'] > 1, 'Scegli una missione numerica.')
        if item == 'swap':
            carried = conn.execute("SELECT data FROM shop_events WHERE player=? AND action='use' AND item='carry' AND week=?", (pid,week()))
            require(all(json.loads(row[0])['target']!=target for row in carried),'Missione già conservata.')
            pool = [a.key for a in CATALOG if a.reward == m['reward'] and a.key not in base]
            require(pool, 'Nessuna alternativa dello stesso valore. Oggetto conservato.')
            data['replacement'] = secrets.choice(pool)
    return json.dumps(data)


def register_shop(app, db, player_write, admin_session, admin_write):
    register_access(app,db,player_write,admin_session,admin_write,stock)

    def shop_session(conn, request):
        check_open(conn)
        session = viewer_session(conn, request)
        if not session:
            raise HTTPException(401, 'Scegli il tuo profilo per entrare nell’Emporio.')
        if not conn.execute('SELECT 1 FROM shop_partners WHERE player=? AND choice IS NOT NULL',
                            (session['player_id'],)).fetchone():
            raise HTTPException(403, 'Scegli il tuo Pokémon per entrare nell’Emporio.')
        return session

    @app.get('/api/shop/stock')
    def shelf(request: Request, response: Response):
        response.headers['Cache-Control'] = 'no-store'
        with db.transaction() as conn:
            shop_session(conn, request)
            return dict(week=week(), items=stock(conn))

    @app.get('/api/shop')
    def catalogue(request: Request, response: Response):
        response.headers['Cache-Control'] = 'private, no-store'
        with db.transaction() as conn:
            session = shop_session(conn, request)
            items = stock(conn)
            result = dict(items=items, week=week(), reset=(datetime.fromisoformat(week()).replace(tzinfo=ROME)+timedelta(days=7)))
            pid = session['player_id']
            rank, balance, name = ranking(conn)[pid]
            for key,(qty,bought) in inventory(conn,pid).items():
                if key in RETIRED_ELO:
                    title, effect = RETIRED_ELO[key]
                    items[key] = dict(group='Elo', name=title, effect=effect, retired=True)
                items[key].update(qty=qty, bought=bought)
            events = conn.execute("""SELECT created,item,cost,action FROM shop_events
                WHERE player=? ORDER BY id DESC LIMIT 100""",(pid,))
            result.update(trusted=trusted(conn,request,pid),owner_name=name, rank=rank, balance=balance, csrf=session['csrf'], player=pid,
                          events=[dict(row) for row in events],
                          missions=player_statistics(conn,pid)['weekly_missions'])
            return result

    @app.put('/api/admin/shop')
    def configure(values: dict[str,int], session=Depends(admin_write)):
        with db.transaction() as conn:
            for k,q in values.items():
                require(k in CATALOGUE and 0 <= q <= 999, 'Quantità non valida.')
                conn.execute('INSERT OR REPLACE INTO shop_stock VALUES (?,?)',(k,q))
        return True

    @app.post('/api/shop/buy')
    def buy(body: Purchase, request: Request, session=Depends(player_write)):
        with db.transaction() as conn:
            check_open(conn)
            pid, k = session['player_id'], body.item
            require(permitted(conn,request,session,pid,body.ticket),'Autorizza con il tuo Pokémon.')
            conn.execute('DELETE FROM shop_permissions WHERE ticket=?',(body.ticket,))
            item = stock(conn).get(k)
            require(item and item['left'], 'Articolo esaurito.')
            rank, balance, _ = ranking(conn)[pid]
            require(rank > 3 or item['group']=='Missioni', 'Sul podio puoi acquistare solo magie delle missioni.')
            require(balance >= item['price'], 'Frammenti insufficienti.')
            require(inventory(conn,pid).get(k,(0,0))[1] < item['limit'], 'Limite settimanale raggiunto.')
            conn.execute("INSERT INTO shop_events(player,item,week,action,cost) VALUES(?,?,?,'buy',?)",
                         (pid,k,week(),item['price']))
        return True

    @app.post('/api/shop/use')
    def use(body: Purchase, request: Request, session=Depends(player_write)):
        with db.transaction() as conn:
            check_open(conn)
            pid, k = session['player_id'], body.item
            require(permitted(conn,request,session,pid,body.ticket),'Autorizza con il tuo Pokémon.')
            conn.execute('DELETE FROM shop_permissions WHERE ticket=?',(body.ticket,))
            require(inventory(conn,pid).get(k,(0,0))[0]>0, 'Oggetto non disponibile.')
            data = mission(conn,pid,k,body.target)
            if k in ('carry','extra','pact'):
                prior = conn.execute("""SELECT data FROM shop_events WHERE player=? AND item=?
                    AND action='use' AND week=?""",(pid,k,week()))
                require(not any(k!='carry' or row[0]==data for row in prior), 'Già attivato questa settimana.')
            conn.execute("INSERT INTO shop_events(player,item,week,action,data) VALUES(?,?,?,'use',?)",(pid,k,week(),data))
        return True

    register_table(app, db, player_write)


def register_table(app, db, player_write):
    @app.post('/api/shop/table/{action}')
    def table(action: str, body: Table, request: Request, session=Depends(player_write)):
        owner, game = session['player_id'], str(body.game)
        require(owner in body.players and len(set(body.players))==len(body.players), 'Tavolo non valido.')
        with db.transaction() as conn:
            if action!='cancel':
                check_open(conn)
            previous = conn.execute('SELECT * FROM shop_games WHERE id=?',(game,)).fetchone()
            require(not conn.execute('SELECT 1 FROM life_result_links WHERE session_id=?',(game,)).fetchone(),
                    'Partita già conclusa.')
            if previous:
                require(previous['owner']==owner and json.loads(previous['roster'])==body.players, 'Tavolo diverso.')
                if action=='cancel':
                    conn.execute('DELETE FROM shop_events WHERE game=?',(game,))
                    conn.execute('UPDATE shop_games SET result=NULL WHERE id=?',(game,))
                    return True
                require(previous['result'], 'Partita annullata.')
                saved = json.loads(previous['result'])
                # Old single-phase games are already complete.
                if saved.get('phase') != 'dice':
                    if action == 'resolve':
                        final = {pid: list(keys) for pid,keys in saved['results'].items() if keys}
                        require(final == {pid: keys for pid,keys in body.choices.items() if keys},
                                'Tiri già definitivi.')
                    return saved
                if action == 'elo':
                    require(saved['elo'] == body.choices, 'Scelte Elo già confermate.')
                    return saved
            if action == 'cancel':
                return True
            require(action in ('options', 'elo', 'resolve'), 'Operazione non valida.')
            require(action != 'resolve' or previous, 'Conferma prima le scelte Elo.')
            ranks = ranking(conn)
            owners = {pid: ranks[pid][2] for pid in body.players if pid in ranks}
            if body.owners:
                require(body.owners == owners, 'I nomi dei giocatori sono cambiati. Rivedi le scelte.')
            category = 'Destino' if previous else 'Gloria'
            available = {}
            enrolled = {row[0] for row in conn.execute('SELECT player FROM shop_partners WHERE choice IS NOT NULL')}
            for pid in body.players:
                require(pid in ranks, 'Profilo non attivo.')
                if pid not in enrolled or ranks[pid][0]<=3:
                    available[pid] = []
                    continue
                used = conn.execute("SELECT count(*) FROM shop_events WHERE player=? AND action='Gloria' AND week=?",
                                    (pid,week())).fetchone()[0]
                # Display eligible options before authorization, without exposing quantities.
                available[pid] = [k for k,(qty,_) in inventory(conn,pid).items()
                                  if qty>0 and category_of(k)==category
                                  and (category!='Gloria' or used<2)]
            if action=='options':
                return {'available':available, 'owners':owners, 'phase':'dice' if previous else 'elo',
                        'elo':saved['elo'] if previous else {}}
            require(set(body.choices)==set(body.players), 'Attendi la scelta di tutti i giocatori.')
            results = {}
            for pid,keys in body.choices.items():
                require(len(keys)<=1, 'Un solo bonus per categoria.')
                if not keys:
                    continue
                key = keys[0]
                require(key in available[pid], 'Bonus non disponibile in questa fase.')
                ticket = body.tickets.get(pid)
                require(permitted(conn,request,session,pid,ticket,game), 'Conferma il bonus con il tuo Pokémon.')
                conn.execute('INSERT INTO shop_events(player,item,week,action,game) VALUES(?,?,?,?,?)',
                             (pid,key,week(),category,game))
                conn.execute('DELETE FROM shop_permissions WHERE ticket=?',(ticket,))
                if previous:
                    rolls = [secrets.randbelow(20)+1 for _ in range({'reroll':1,'double':1,'triple':2}.get(key,0))]
                    results[pid] = {key: rolls}
            if not previous:
                outcome = {'phase':'dice', 'elo':body.choices, 'owners':owners}
                conn.execute('INSERT INTO shop_games VALUES(?,?,?,?,?)',
                             (game,owner,json.dumps(body.players),json.dumps(outcome),int(time.time())))
            else:
                outcome = {'phase':'done', 'elo':saved['elo'], 'results':results, 'owners':owners}
                conn.execute('UPDATE shop_games SET result=? WHERE id=?',(json.dumps(outcome),game))
            return outcome
