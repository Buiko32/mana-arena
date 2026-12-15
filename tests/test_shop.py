from uuid import uuid4

from app.service import boosted
from test_api import admin_headers, app_factory, client, player


def group(client):
    admin = admin_headers(client)
    assert client.put('/api/admin/shop/release',headers=admin,json={'enabled':True}).is_success
    ids = [player(client,admin,n)['id'] for n in ('Ada','Bea','Ciro','Dora','Elia','Fabio')]
    with client.app.state.db.transaction() as conn:
        for i in range(130):
            conn.execute("""INSERT INTO result_proposals(id,proposer_id,opponent_id,winner_id,status,created_at)
                VALUES (?,?,?,?,'confirmed','2026-10-10 12:00:00')""",(str(uuid4()),ids[-1],ids[0],ids[0]))
    return ids,admin


def login(client,pid):
    token = client.post('/api/player/login',json={'player_id':pid}).json()['csrf_token']
    headers={'X-Player-CSRF':token}
    if not client.get('/api/shop/status').json()['enrolled']:
        options=client.post('/api/shop/choices',headers=headers).json()
        assert client.post('/api/shop/choose',headers=headers,json={'number':options[0]}).is_success
    return headers


def test_enrolled_stock_and_limits(client):
    ids,admin = group(client)
    for path in ('/api/shop','/api/shop/stock'):
        assert client.get(path).status_code == 401
    assert client.post('/api/shop/buy',json={'item':'immune'}).status_code==401
    client.post('/api/player/login',json={'player_id':ids[0]})
    for path in ('/api/shop','/api/shop/stock'):
        assert client.get(path).status_code == 403
    login(client,ids[0])
    public = client.get('/api/shop/stock').json()
    assert 'events' not in public
    assert [v['left'] for v in public['items'].values()] == [10,8,6,4,2,3,3,2,10,5,4,5,3]
    assert {k:v['price'] for k,v in public['items'].items() if v['group']=='Elo'} == {
        'win5':30, 'shield5':25, 'risk':20}
    token = login(client,ids[-1])
    assert client.post('/api/shop/buy',headers=token,json={'item':'immune'}).status_code==409
    for _ in range(2):
        assert client.post('/api/shop/buy',headers=token,json={'item':'risk'}).is_success
    assert client.post('/api/shop/buy',headers=token,json={'item':'risk'}).status_code==409
    data = client.get('/api/shop').json()
    assert data['owner_name']=='Fabio'
    assert data['balance']==90 and data['items']['risk']['qty']==2
    assert data['items']['risk']['left']==0
    assert client.post('/api/shop/buy',headers=token,json={'item':'triple'}).is_success
    assert client.post('/api/shop/buy',headers=token,json={'item':'triple'}).status_code==409
    assert client.put('/api/admin/shop',headers=admin,json={'double':0}).is_success
    assert client.get('/api/shop').json()['items']['double']['left']==0


def test_podium_can_buy_and_use_elo_and_dice(client):
    ids,_ = group(client)
    with client.app.state.db.transaction() as conn:
        for pid in ids[1:3]:
            for _ in range(50):
                conn.execute("""INSERT INTO result_proposals(id,proposer_id,opponent_id,winner_id,status,created_at)
                    VALUES (?,?,?,?,'confirmed','2026-10-11 12:00:00')""",(str(uuid4()),ids[-1],pid,pid))
    podium = client.get('/api/public/ranking').json()[:3]
    assert {row['rank'] for row in podium} == {1,2,3}
    for row in podium:
        assert row['can_spend_mana_fragments']
        pid = row['id']
        token = login(client,pid)
        number = client.post('/api/shop/reminder',headers=token).json()
        for key in ('win5','reroll'):
            assert client.post('/api/shop/buy',headers=token,json={'item':key}).is_success
        game = str(uuid4())
        table = {'game':game,'players':[pid,ids[-1]]}
        for phase,key in [('elo','win5'),('resolve','reroll')]:
            options = client.post('/api/shop/table/options',headers=token,json=table).json()
            assert options['available'][pid] == [key]
            grant = client.post('/api/shop/authorize',headers=token,json={'number':number,'player':pid,'game':game})
            payload = dict(table,choices={pid:[key],ids[-1]:[]},tickets={pid:grant.json()['ticket']})
            assert client.post('/api/shop/table/'+phase,headers=token,json=payload).is_success
        items = client.get('/api/shop').json()['items']
        assert items['win5']['qty'] == items['reroll']['qty'] == 0


def test_reservations_idempotent_and_refunded(client):
    ids,_ = group(client)
    token=login(client,ids[-1])
    for key in ('double','win5','extra'):
        assert client.post('/api/shop/buy',headers=token,json={'item':key}).is_success
    assert client.post('/api/shop/use',headers=token,json={'item':'extra'}).is_success
    missions=client.get('/api/shop').json()['missions']
    assert missions[-1]['extra'] and missions[-1]['progress']==0
    table={'game':str(uuid4()),'players':ids[-2:],'choices':{ids[-2]:[],ids[-1]:['win5']}}
    url='/api/shop/table/'
    number=client.post('/api/shop/reminder',headers=token).json()
    def verify():
        return client.post('/api/shop/authorize',headers=token,
                           json={'number':number,'player':ids[-1],'game':table['game']}).json()['ticket']
    assert client.post(url+'resolve',headers=token,json=table).status_code==409
    assert client.post(url+'elo',headers=token,json=table).status_code==409
    table['tickets']={ids[-1]:verify()}
    assert client.post(url+'elo',headers=token,json=dict(table,choices={ids[-1]:['win5']})).status_code==409
    assert client.post(url+'elo',headers=token,json=table).is_success
    assert client.post(url+'elo',headers=token,json=table).is_success
    assert client.post(url+'resolve',headers=token,json=table).status_code==409
    table['choices'][ids[-1]]=['double']
    assert client.post(url+'elo',headers=token,json=table).status_code==409
    assert client.post(url+'resolve',headers=token,json=table).status_code==409
    table['tickets']={ids[-1]:verify()}
    first=client.post(url+'resolve',headers=token,json=table)
    assert first.is_success
    assert client.post(url+'resolve',headers=token,json=table).json()==first.json()
    changed=dict(table, choices={ids[-2]:[],ids[-1]:['plus']})
    assert client.post(url+'resolve',headers=token,json=changed).status_code==409
    assert client.get('/api/shop').json()['items']['double']['qty']==0
    assert client.post(url+'cancel',headers=token,json=table).is_success
    assert client.get('/api/shop').json()['items']['double']['qty']==1


def test_elo_modifiers():
    for key,gain,loss in [('shield5',8,-3),('win5',13,-8),('balance',13,-3),
                          ('shield10',8,0),('immune',8,0),('win10',18,-8),('risk',18,-13)]:
        match={'boosts':{'p':key}}
        assert boosted(match,{'id':'p'},8)==gain
        assert boosted(match,{'id':'p'},-8)==loss
        assert boosted(match,{'id':'p'},0)==0
        assert boosted(match,{'id':'other'},-8)==-8


def test_week_change_replenishes_stock_without_losing_items(client,monkeypatch):
    ids,admin=group(client)
    monkeypatch.setattr('app.shop.week',lambda:'2026-12-14')
    token=login(client,ids[-1])
    assert client.put('/api/admin/shop',headers=admin,json={'reroll':1}).is_success
    assert client.post('/api/shop/buy',headers=token,json={'item':'reroll'}).is_success
    first=client.get('/api/shop').json()['items']['reroll']
    assert (first['left'],first['qty'],first['bought'])==(0,1,1)
    monkeypatch.setattr('app.shop.week',lambda:'2026-12-21')
    second=client.get('/api/shop').json()['items']['reroll']
    assert (second['left'],second['qty'],second['bought'])==(1,1,0)


def test_confirmed_elo_boost_and_partner(client):
    ids,_=group(client)
    pid,other=ids[-1],ids[-2]
    token=login(client,pid)
    # A purchase made before this item was removed must still work.
    with client.app.state.db.transaction() as conn:
        conn.execute("INSERT INTO shop_events(player,item,week,action,cost) VALUES(?, 'immune','2026-12-07','buy',120)",(pid,))
    old=client.get('/api/shop').json()['items']['immune']
    assert old['retired'] and old['qty']==1
    assert 'immune' not in client.get('/api/shop/stock').json()['items']
    number=client.post('/api/shop/reminder',headers=token).json()
    owner=login(client,other)
    sid=str(uuid4())
    table={'game':sid,'players':[pid,other],'choices':{pid:['immune'],other:[]}}
    url='/api/shop/table/'
    assert client.post(url+'elo',headers=owner,json=table).status_code==409
    grant=client.post('/api/shop/authorize',headers=owner,json={'number':number,'player':pid,'game':sid})
    table['tickets']={pid:grant.json()['ticket']}
    table['owners']=client.post(url+'options',headers=owner,json=table).json()['owners']
    assert table['owners']=={pid:'Fabio',other:'Elia'}
    wrong=dict(table,owners={pid:'Elia',other:'Fabio'})
    assert client.post(url+'elo',headers=owner,json=wrong).status_code==409
    assert client.post(url+'elo',headers=owner,json=table).is_success
    assert client.post(url+'elo',headers=owner,json=dict(table,game=str(uuid4()))).status_code==409
    game={'format':'duel','session_id':sid,'started_at':'2026-12-14T12:00:00Z',
          'ended_at':'2026-12-14T12:02:00Z','starting_life':20,'winner':'Elia',
          'players':[{'name':name,'members':[{'id':i,'name':name}],
                      'initial_life':20,'final_life':20} for i,name in [(pid,'Fabio'),(other,'Elia')]],
          'changes':[],'result_target':{'kind':'friendly','proposer_id':other}}
    result=client.post('/api/life/games',json=game,headers=owner).json()
    assert result['result_status']=='confirmed'
    change=next(row for row in result['elo_changes'] if row['id']==pid)
    assert change['previous_rating']==change['rating']
    assert client.post(url+'cancel',headers=owner,json=table).status_code==409


def test_mission_modifiers_and_extra_rewards_do_not_change_platinum(client,monkeypatch):
    from app.weekly_missions import CATALOG
    selected=tuple(m for m in CATALOG if m.key in ('play_5','play_10','win_5_matches','days','opponents_3'))
    monkeypatch.setattr('app.weekly_missions.assigned_missions',lambda pid,week:selected)
    ids,_=group(client)
    token=login(client,ids[-1])
    for key,target in [('swap','days'),('step','play_5'),('carry','play_10'),('extra',''),('pact','')]:
        assert client.post('/api/shop/buy',headers=token,json={'item':key}).is_success
        assert client.post('/api/shop/use',headers=token,json={'item':key,'target':target}).is_success
    missions={m['key']:m for m in client.get('/api/shop').json()['missions']}
    assert missions['play_5']['progress']==1
    assert 'days' not in missions and missions['platinum']['target']==5
    with client.app.state.db.transaction() as conn:
        from app.weekly_missions import WeeklyMissions,week_start
        from datetime import datetime,timezone,timedelta
        wallet=WeeklyMissions(conn)
        now=datetime.now(timezone.utc)
        for _ in range(7):
            wallet.record(now.isoformat(),ids[-1],{ids[0]},won=True)
        items=wallet.current(ids[-1],now=now)
        assert sum(m['reward'] for m in items if m.get('extra') and m['completed'])==75
        assert wallet.balance(ids[-1])==sum(m['reward'] for m in items if m['completed'])
        carried=wallet.render(ids[-1],week_start(now)+timedelta(days=7))[-1]
        assert carried['key']=='carry_play_10' and carried['progress']==7


def test_release_and_private_choice(client):
    assert client.get('/api/shop/status').json()=={'enabled':False}
    assert client.get('/api/shop').status_code==403
    assert client.get('/api/shop/stock').status_code==403
    assert client.get('/organizza/prova/dadi').status_code==401
    ids,admin=group(client)
    for page in ('benvenuto','emporio','dadi','live'):
        demo=client.get('/organizza/prova/'+page)
        assert demo.is_success and '__CATALOG__' not in demo.text
    pid=ids[-1]
    token={'X-Player-CSRF':client.post('/api/player/login',json={'player_id':pid}).json()['csrf_token']}
    assert not client.get('/api/shop/status').json()['enrolled']
    offer=client.post('/api/shop/choices',headers=token).json()
    assert len(set(offer))==3 and all(1<=n<=151 for n in offer)
    assert client.post('/api/shop/choices',headers=token).json()==offer
    invalid=next(n for n in range(1,152) if n not in offer)
    assert client.post('/api/shop/choose',headers=token,json={'number':invalid}).status_code==409
    assert client.post('/api/shop/choose',headers=token,json={'number':offer[0]}).is_success
    assert client.post('/api/shop/choices',headers=token).status_code==409
    assert client.post('/api/shop/reminder',headers=token).json()==offer[0]
    with client.app.state.db.transaction() as conn:
        saved=conn.execute('SELECT choice,offer FROM shop_partners WHERE player=?',(pid,)).fetchone()
        assert len(saved['choice'])==64 and saved['offer'] is None
    assert 'choice' not in client.get('/api/shop/status').json()
    assert 'choice' not in client.get('/api/admin/shop').json()['players'][0]
    other=login(client,pid)
    assert client.post('/api/shop/reminder',headers=other).status_code==403
    assert client.post('/api/shop/buy',headers=other,json={'item':'double'}).status_code==409
    def challenge():
        return client.post('/api/shop/challenge', headers=other, json={'player':pid})
    trio = challenge().json()
    assert len(trio) == len(set(trio)) == 3 and offer[0] in trio
    assert all(1 <= n <= 151 for n in trio)
    assert set(challenge().json()) == set(trio)
    wrong = next(n for n in trio if n != offer[0])
    assert client.post('/api/shop/authorize',headers=other,json={'number':wrong,'player':pid}).status_code==403
    grant=client.post('/api/shop/authorize',headers=other,json={'number':offer[0],'player':pid}).json()
    purchase={'item':'double',**grant}
    assert client.post('/api/shop/buy',headers=other,json=purchase).is_success
    assert client.post('/api/shop/buy',headers=other,json=purchase).status_code==409
    for _ in range(2):
        assert client.post('/api/shop/authorize',headers=other,json={'number':wrong,'player':pid}).status_code==403
    assert challenge().status_code == 429
    assert client.post('/api/shop/authorize',headers=other,json={'number':offer[0],'player':pid}).status_code==429
    assert client.put('/api/admin/shop/release',headers=admin,json={'enabled':False}).is_success
    assert challenge().status_code == 403
    assert client.post('/api/shop/buy',headers=other,json=purchase).status_code==403
    assert client.get('/api/admin/shop').json()['items']['double']['left']==3
    assert client.delete('/api/admin/shop/partner/'+pid,headers=admin).is_success
    assert client.put('/api/admin/shop/release',headers=admin,json={'enabled':True}).is_success
    assert not client.get('/api/shop/status').json()['enrolled']


def test_shared_offers_cannot_produce_duplicate_choices(client):
    import json
    ids, admin = group(client)
    def sign_in(pid):
        result = client.post('/api/player/login', json={'player_id':pid})
        return {'X-Player-CSRF': result.json()['csrf_token']}

    a, b = ids[:2]
    first = sign_in(a)
    offer = client.post('/api/shop/choices', headers=first).json()
    with client.app.state.db.transaction() as conn:
        conn.execute('INSERT INTO shop_partners(player,offer) VALUES (?,?)', (b,json.dumps(offer)))
    pick = {'number':offer[0]}
    assert client.post('/api/shop/choose',headers=first,json=pick).is_success
    second = sign_in(b)
    assert client.post('/api/shop/choose',headers=second,json=pick).status_code==409
    updated = client.post('/api/shop/choices',headers=second).json()
    assert len(set(updated))==3 and offer[0] not in updated
    assert set(offer[1:]) <= set(updated)
    assert client.post('/api/shop/choose',headers=second,json={'number':updated[0]}).is_success
    from app.shop_access import available_numbers
    key=client.app.state.auth.secret
    with client.app.state.db.transaction() as conn:
        assert len(available_numbers(conn,key))==149
    assert client.delete('/api/admin/shop/partner/'+a,headers=admin).is_success
    with client.app.state.db.transaction() as conn:
        assert offer[0] in available_numbers(conn,key)


def test_partner_upgrade_and_last_free_choices(client):
    import hashlib
    import hmac
    from app.shop_access import fingerprint,migrate_partners
    ids,_=group(client)
    key=client.app.state.auth.secret
    with client.app.state.db.transaction() as conn:
        for pid in ids[:2]:
            old=hmac.new(key,f'shop-partner:{pid}:25'.encode(),hashlib.sha256).hexdigest()
            conn.execute('INSERT INTO shop_partners(player,choice) VALUES (?,?)',(pid,old))
        migrate_partners(conn,key)
        assert [tuple(r) for r in conn.execute('SELECT player,choice FROM shop_partners')]==[(ids[0],fingerprint(key,25))]
        for n in range(1,151):
            if n!=25:
                conn.execute('INSERT INTO shop_partners(player,choice) VALUES (?,?)',(str(n),fingerprint(key,n)))
    login(client,ids[1])
    token={'X-Player-CSRF':client.post('/api/player/login',json={'player_id':ids[2]}).json()['csrf_token']}
    assert client.post('/api/shop/choices',headers=token).status_code==409


def test_no_modifiers_is_final_even_with_a_new_ticket(client):
    ids,_ = group(client)
    pid = ids[-1]
    headers = login(client,pid)
    assert client.post('/api/shop/buy',headers=headers,json={'item':'plus'}).is_success
    table = {'game':str(uuid4()), 'players':ids[-2:], 'choices':{i:[] for i in ids[-2:]}}
    url='/api/shop/table/'
    assert client.post(url+'elo',headers=headers,json=table).is_success
    assert client.post(url+'resolve',headers=headers,json=table).json()['results']=={}
    number=client.post('/api/shop/reminder',headers=headers).json()
    ticket=client.post('/api/shop/authorize',headers=headers,
                       json={'number':number,'player':pid,'game':table['game']}).json()['ticket']
    table['tickets']={pid:ticket}
    table['choices'][pid]=['plus']
    assert client.post(url+'resolve',headers=headers,json=table).status_code==409
    assert client.get('/api/shop').json()['items']['plus']['qty']==1
