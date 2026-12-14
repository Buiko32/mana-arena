from uuid import uuid4

from app.service import boosted
from test_api import admin_headers, app_factory, client, player


def group(client):
    admin = admin_headers(client)
    ids = [player(client,admin,n)['id'] for n in ('Ada','Bea','Ciro','Dora','Elia','Fabio')]
    with client.app.state.db.transaction() as conn:
        for i in range(130):
            conn.execute("""INSERT INTO result_proposals(id,proposer_id,opponent_id,winner_id,status,created_at)
                VALUES (?,?,?,?,'confirmed','2026-10-10 12:00:00')""",(str(uuid4()),ids[-1],ids[0],ids[0]))
    return ids,admin


def login(client,pid):
    token = client.post('/api/player/login',json={'player_id':pid}).json()['csrf_token']
    return {'X-Player-CSRF':token}


def test_public_stock_and_limits(client):
    ids,admin = group(client)
    public = client.get('/api/shop').json()
    assert 'events' not in public
    assert [v['left'] for v in public['items'].values()] == [10,8,6,4,2,5,5,3,3,2,1,10,5,4,5,3]
    assert client.post('/api/shop/buy',json={'item':'immune'}).status_code==401
    first = login(client,ids[0])
    assert client.post('/api/shop/buy',headers=first,json={'item':'immune'}).status_code==409
    token = login(client,ids[-1])
    assert client.post('/api/shop/buy',headers=token,json={'item':'immune'}).is_success
    assert client.post('/api/shop/buy',headers=token,json={'item':'immune'}).status_code==409
    data = client.get('/api/shop').json()
    assert data['owner_name']=='Fabio'
    assert data['balance']==10 and data['items']['immune']['qty']==1
    assert data['items']['immune']['left']==0
    assert client.post('/api/shop/buy',headers=token,json={'item':'double'}).status_code==409
    assert client.put('/api/admin/shop',headers=admin,json={'double':0}).is_success
    assert client.get('/api/shop').json()['items']['double']['left']==0


def test_reservations_idempotent_and_refunded(client):
    ids,_ = group(client)
    token=login(client,ids[-1])
    for key in ('double','win5','extra'):
        assert client.post('/api/shop/buy',headers=token,json={'item':key}).is_success
    assert client.post('/api/shop/use',headers=token,json={'item':'extra'}).is_success
    missions=client.get('/api/shop').json()['missions']
    assert missions[-1]['extra'] and missions[-1]['progress']==0
    table={'game':str(uuid4()),'players':ids[-2:],'choices':{ids[-1]:['double','win5']}}
    url='/api/shop/table/'
    first=client.post(url+'resolve',headers=token,json=table)
    assert first.is_success
    assert client.post(url+'resolve',headers=token,json=table).json()==first.json()
    assert client.get('/api/shop').json()['items']['double']['qty']==0
    assert client.post(url+'cancel',headers=token,json=table).is_success
    assert client.get('/api/shop').json()['items']['double']['qty']==1


def test_elo_modifiers():
    for key,gain,loss in [('shield5',8,-3),('win5',13,-8),('balance',13,-3),
                          ('shield10',8,0),('immune',8,0),('win10',18,-8)]:
        match={'boosts':{'p':key}}
        assert boosted(match,{'id':'p'},8)==gain
        assert boosted(match,{'id':'p'},-8)==loss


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


def test_confirmed_elo_boost_and_table_code(client):
    ids,_=group(client)
    pid,other=ids[-1],ids[-2]
    token=login(client,pid)
    assert client.post('/api/shop/buy',headers=token,json={'item':'immune'}).is_success
    code=client.post('/api/shop/code',headers=token).json()['code']
    owner=login(client,other)
    sid=str(uuid4())
    table={'game':sid,'players':[pid,other],'choices':{pid:['immune']}}
    url='/api/shop/table/'
    assert client.post(url+'resolve',headers=owner,json=table).status_code==409
    table['codes']={pid:code}
    table['owners']=client.post(url+'options',headers=owner,json=table).json()['owners']
    assert table['owners']=={pid:'Fabio',other:'Elia'}
    wrong=dict(table,owners={pid:'Elia',other:'Fabio'})
    assert client.post(url+'resolve',headers=owner,json=wrong).status_code==409
    assert client.post(url+'resolve',headers=owner,json=table).is_success
    assert client.post(url+'resolve',headers=owner,json=dict(table,game=str(uuid4()))).status_code==409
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
