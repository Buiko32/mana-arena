const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname,'../app/static/live-arena.js'),'utf8');
class Node {
  constructor(tag) {
    this.tag=tag; this.children=[]; this.dataset={}; this.className=''; this.textContent=''; this.open=false;
    const values=new Map();
    this.style={setProperty:(key,value)=>values.set(key,value),getPropertyValue:key=>values.get(key)};
  }
  append(...nodes){this.children.push(...nodes)}
  prepend(...nodes){this.children.unshift(...nodes)}
  replaceChildren(...nodes){this.children=nodes}
  setAttribute(){}
  addEventListener(){}
  getBoundingClientRect(){return {left:0,top:0,width:300,height:200,bottom:200}}
  querySelectorAll(selector){
    const found=[];
    for(const child of this.children){
      if(child.className.split(' ').includes(selector.slice(1)))found.push(child);
      found.push(...child.querySelectorAll(selector));
    }
    return found;
  }
  querySelector(selector){return this.querySelectorAll(selector)[0] || null}
  get text(){return this.textContent + this.children.map(child=>child.text).join(' ')}
}
function setup(reduced=false){
  const window={matchMedia:()=>({matches:reduced})};
  const document={hidden:false,createElement:tag=>new Node(tag)};
  vm.runInNewContext(source,{window,document,Intl});
  return {arena:window.ManaLiveArena,host:new Node('div')};
}
const market={id:'match',players:['a','b'],names:['Anna','Bruno'],totals:[10,30],counts:[1,2],recent:[]};
const game={sides:[{members:[{id:'b',name:'Bruno'}],life:17},{members:[{id:'a',name:'Anna'}],life:20}],prediction:[55,45]};
test('support follows player id even when live side order differs',()=>{
  const {arena,host}=setup();
  arena.render(host,market,game,{},id=>id);
  const stats=host.querySelectorAll('.arena-distribution-side');
  assert.match(stats[0].text,/75%.*Bruno.*30 frammenti/);
  assert.match(stats[1].text,/25%.*Anna.*10 frammenti/);
  assert.match(host.text,/♥ 17 PV/);
  assert.equal(host.querySelectorAll('.arena-gem').length,0);
  arena.render(host,{...market,totals:[15,30]},game,{},id=>id);
  const gems=host.querySelectorAll('.arena-gem');
  assert.ok(gems.length>0);
  assert.equal(gems[0].style.getPropertyValue('--energy'),'#47e1e2');
  arena.render(host,{...market,totals:[15,30]},game,{},id=>id);
  assert.equal(host.querySelectorAll('.arena-gem').length,gems.length);
});
test('pre-live, zero totals, stale updates and reduced motion are safe',()=>{
  const {arena,host}=setup(true);
  arena.render(host,{...market,totals:[0,0],counts:[0,0]},null,{},id=>id);
  assert.match(host.text,/Nessuna puntata registrata/);
  assert.equal(host.querySelector('.arena-recent').open,false);
  arena.render(host,market,game,{b:{name:'Arcanis',archetype:'ombra',theme:'verde',frame:'argento'}},id=>id,true);
  assert.doesNotMatch(host.text,/Arcanis|Signore delle ombre/);
  assert.match(host.text,/Dati non aggiornati/);
  assert.equal(host.querySelectorAll('.arena-gem').length,0);
  arena.render(host,market,game,{},id=>id);
  arena.render(host,{...market,totals:[20,40]},game,{},id=>id);
  assert.equal(host.querySelectorAll('.arena-gem').length,0);
});

test('all frame styles border the card containing the artwork and caption',()=>{
  const {arena}=setup();
  const path=require('node:path');
  const css=fs.readFileSync(path.join(__dirname,'../app/static/fantasy-shell.css'),'utf8');
  const theme=fs.readFileSync(path.join(__dirname,'../app/static/grimorio.css'),'utf8');
  assert.match(css,/\.arena-hero-frame::after\s*\{[^}]*border:[^}]*solid transparent;[^}]*border-image:var\(--portrait-frame-image\)/);
  assert.deepEqual(Object.keys(arena.frames),['none','ember','frost','grove','void']);
  for(const frame of Object.keys(arena.frames)){
    const card=arena.portrait('a','Anna',{a:{theme:'verde',frame}},0,20);
    const art=card.querySelector('.arena-hero-art');
    const caption=card.querySelector('.arena-hero-caption');
    assert.ok(card.className.split(' ').includes('arena-hero-frame'));
    assert.equal(card.dataset.frame,frame);
    assert.equal(card.querySelector('.arena-hero-frame'),null);
    assert.ok(art.querySelector('.summoner-stack'));
    assert.ok(caption.querySelector('.arena-vitality'));
    assert.deepEqual(card.children,[art,caption]);
    assert.equal(card.dataset.theme,'verde');
    assert.ok(theme.includes('frame-'+frame+'.svg'));
    const svg=fs.readFileSync(path.join(__dirname,'../app/static/grimorio/frame-'+frame+'.svg'),'utf8');
    assert.match(svg,/^<svg .*viewBox="0 0 512 512"/);
  }
});
test('all generated artwork is shipped in the static directory as WebP',()=>{
  const path = require('node:path');
  for(const name of ['arena','arena-mobile','arcano','custode','ombra','elementale','fragment']){
    const bytes=fs.readFileSync(path.join(__dirname,'../app/static/live-art/'+name+'.webp'));
    assert.equal(bytes.subarray(0,4).toString('ascii'),'RIFF');
    assert.equal(bytes.subarray(8,12).toString('ascii'),'WEBP');
  }
  const css=fs.readFileSync(path.join(__dirname,'../app/static/live-arena.css'),'utf8');
  assert.match(css,/live-art\/arena-mobile\.webp/);
  assert.match(css,/live-art\/fragment\.webp/);
  assert.ok(!css.includes('live-arena-backdrop.svg'));
});

test('live view has one compact panel and a modular portrait for each player',()=>{
  const {arena,host}=setup();
  arena.render(host,market,game,{},id=>id);
  assert.equal(host.querySelector('.arena-dual-layout'),null);
  assert.equal(host.querySelector('.arena-overview'),null);
  assert.equal(host.querySelectorAll('.arena-hero').length,2);
  assert.equal(host.querySelector('.arena-recent').open,false);
  assert.ok(host.querySelector('.arena-battle'));
  assert.match(host.text,/Frammenti scommessi/);
  assert.doesNotMatch(host.text,/puntat[ae] total[ei]/);
  arena.render(host,market,null,{},id=>id);
  assert.equal(host.querySelector('.arena-battle'),null);
});
test('all generated fantasy art is available as valid WebP files',()=>{
  const path=require('node:path');
  for(const name of ['logo','arena','arena-mobile','frame','arcano-m','custode-m','arcano-f','elementale-f','crystal-violet','crystal-cyan']){
    const bytes=fs.readFileSync(path.join(__dirname,'../app/static/fantasy/'+name+'.webp'));
    assert.equal(bytes.subarray(0,4).toString('ascii'),'RIFF');
    assert.equal(bytes.subarray(8,12).toString('ascii'),'WEBP');
  }
});

test('modular portraits stack aligned eyes, outfit, scarf and hair with safe defaults',()=>{
  const {arena,host}=setup();
  const custom={archetype:'custom',hair:'braided',eyes:'cyan',robe:'crimson',scarf:'violet'};
  const stack=arena.avatarArt(arena.settings('a',{a:custom}));
  assert.deepEqual(Array.from(stack.children,n=>n.dataset.layer),['base','eyes-cyan','robe-crimson','scarf-violet','hair-braided']);
  assert.equal(Object.keys(arena.layerOptions.hair).length,10);
  const fallback=arena.settings('a',{a:{archetype:'custom',hair:'../bad',eyes:'invalid'}});
  assert.equal(fallback.hair,'short');assert.equal(fallback.eyes,'natural');
  arena.render(host,market,game,{a:custom},id=>id);
  assert.equal(host.querySelectorAll('.summoner-stack').length,2);
  const bytes=fs.readFileSync(require('node:path').join(__dirname,'../app/static/grimorio/heads.webp'));
  assert.equal(bytes.subarray(0,4).toString('ascii'),'RIFF');
  assert.equal(bytes.subarray(8,12).toString('ascii'),'WEBP');
});

test('live scene and artwork persist when life, odds or support changes',()=>{
  const {arena,host}=setup();
  const custom={a:{archetype:'custom',hair:'long',eyes:'cyan'}};
  arena.render(host,market,game,custom,id=>id);
  const scene=host.children[0],hero=host.querySelectorAll('.arena-hero')[0],art=host.querySelectorAll('.summoner-stack')[0];
  const next={...game,sides:game.sides.map((s,i)=>({...s,initial:20,life:i===0?12:25}))};
  arena.render(host,market,next,custom,id=>id);
  assert.equal(host.children[0],scene);assert.equal(host.querySelectorAll('.arena-hero')[0],hero);
  assert.equal(host.querySelectorAll('.summoner-stack')[0],art);
  assert.equal(hero.dataset.lifeChange,'loss');
  assert.match(hero.text,/♥ 12 PV/);
  arena.render(host,{...market,totals:[10,40]},next,custom,id=>id);
  assert.equal(host.children[0],scene);assert.ok(host.querySelectorAll('.arena-gem').length>0);
});
test('duel without a market stays cinematic without fabricated support',()=>{
  const {arena,host}=setup();
  arena.render(host,null,game,{},id=>id);
  assert.ok(host.querySelector('.arena-battle'));
  assert.match(host.text,/Puntate non disponibili/);
  assert.equal(host.querySelectorAll('.arena-ambient-gem').length,0);
  assert.equal(host.querySelectorAll('.arena-gem').length,0);
});
test('ambient support is bounded, stale and reduced motion stop the flow',()=>{
  const {arena,host}=setup();
  arena.render(host,market,game,{},id=>id);
  assert.equal(host.querySelectorAll('.arena-ambient-gem').length,8);
  arena.render(host,market,game,{},id=>id,true);
  assert.equal(host.querySelectorAll('.arena-ambient-gem').length,0);
  const reduced=setup(true);
  reduced.arena.render(reduced.host,market,game,{},id=>id);
  assert.equal(reduced.host.querySelectorAll('.arena-ambient-gem').length,0);
});

test('audience is real server data and does not recreate the scene; stale markets do not pause fresh scores',()=>{
  const {arena,host}=setup();
  arena.render(host,market,{...game,spectators:3},{},id=>id,false,true);
  const scene=host.children[0];
  assert.match(host.text,/3 spettatori/);
  assert.match(host.text,/Puntate non aggiornate/);
  assert.equal(host.querySelector('.arena-live-badge').textContent,'● LIVE');
  arena.render(host,market,{...game,spectators:1},{},id=>id,false,false);
  assert.equal(host.children[0],scene);assert.match(host.text,/1 spettatore/);
});

test('team and free-for-all show every player, shared life and no fabricated bets',()=>{
  const {arena,host}=setup();
  const teams={id:'teams',format:'team',spectators:2,sides:[{members:[{id:'a',name:'Anna'},{id:'c',name:'Carla'}],initial:30,life:30},{members:[{id:'b',name:'Bruno'}],initial:30,life:24}]};
  arena.render(host,null,teams,{a:{archetype:'custom'}},id=>id);
  assert.equal(host.querySelectorAll('.arena-hero').length,3);
  assert.equal(host.querySelectorAll('.arena-group-side').length,2);
  assert.match(host.text,/♥ 24 PV/);assert.match(host.text,/Puntate non disponibili/);
  const scene=host.children[0];
  arena.render(host,null,{...teams,sides:[teams.sides[0],{...teams.sides[1],life:19}]},{a:{archetype:'custom'}},id=>id);
  assert.equal(host.children[0],scene);assert.match(host.text,/♥ 19 PV/);
  assert.match(host.text,/2 spettatori/);
  assert.deepEqual(host.querySelectorAll('.arena-group-side').map(side=>side.dataset.lifeChange),[undefined,'loss']);
  const ffa={id:'ffa',format:'ffa',sides:[{members:[{id:'a',name:'Anna'}],initial:20,life:20},{members:[{id:'b',name:'Bruno'}],initial:20,life:15},{members:[{id:null,name:'Ospite'}],initial:20,life:0}]};
  arena.render(host,null,ffa,{},id=>id);
  assert.equal(host.querySelectorAll('.arena-group-side').length,3);
  assert.equal(host.querySelectorAll('.arena-group-side')[2].dataset.defeated,'true');
  assert.match(host.text,/Ospite/);
});

test('mana burst shows actual added fragments and group to duel navigation is safe',()=>{
  const {arena,host}=setup();
  const group={...game,id:'group',format:'team'};
  arena.render(host,null,group,{},id=>id);
  arena.render(host,market,game,{},id=>id);
  arena.render(host,{...market,totals:[10,45]},game,{},id=>id);
  assert.match(host.querySelectorAll('.arena-hero')[0].text,/\+15 Mana/);
  assert.equal(host.querySelectorAll('.arena-hero')[1].dataset.manaBurst,undefined);
});

test('live portraits follow each saved profile, not the side or a shared backdrop',()=>{
  const {arena,host}=setup();
  const saved={a:{archetype:'custom',hair:'braided',eyes:'green',name:'Astra'},b:{archetype:'elementale-f',theme:'rosso',name:'Ember'}};
  arena.render(host,market,game,saved,id=>id);
  const heroes=host.querySelectorAll('.arena-hero');
  assert.equal(heroes[0].dataset.theme,'rosso');
  assert.equal(heroes[0].querySelector('.summoner-stack').children.at(-1).dataset.layer,'hair-short');
  assert.match(heroes[0].text,/Bruno/);
  assert.doesNotMatch(heroes[0].text,/Ember|Elementalista/);
  assert.equal(heroes[1].querySelector('.summoner-stack').children.at(-1).dataset.layer,'hair-braided');
  assert.match(heroes[1].text,/Anna/);
  assert.doesNotMatch(heroes[1].text,/Astra|Evocatore personalizzato/);
  assert.equal(host.querySelectorAll('.arena-unconfigured').length,0);
  arena.render(host,market,game,{a:saved.a},id=>id);
  assert.equal(host.querySelectorAll('.summoner-stack').length,2);
  assert.equal(host.querySelectorAll('.arena-pool').length,1);
  assert.equal(host.querySelectorAll('.arena-distribution').length,1);
  assert.equal(host.querySelector('.arena-recent').open,false);
  arena.render(host,{...market,recent:[{name:'Carla',selection:'a',amount:5}]},game,{a:saved.a},id=>id);
  assert.match(host.querySelector('.arena-recent').text,/Carla.*5.*Anna/);
});


test('live teams adapt to one, two or three profiles per side, including unequal teams',()=>{
  const {arena,host}=setup();
  const members=(side,count)=>Array.from({length:count},(_,i)=>({id:side+i,name:side+' player '+i}));
  const saved=Object.fromEntries([...members('a',6),...members('b',6)].map((m,i)=>[m.id,{name:'Evocatore '+m.id,archetype:i%2?'custom':'arcano-f',frame:['ember','frost','void'][i%3]}]));
  for(const [a,b] of [[1,1],[2,2],[3,3],[1,3],[2,3],[4,6]]){
    const game={id:'teams',format:'team',sides:[{members:members('a',a),initial:30,life:27},{members:members('b',b),initial:30,life:24}]};
    arena.render(host,null,game,saved,id=>id);
    assert.equal(host.querySelectorAll('.arena-hero').length,a+b);
    const groups=host.querySelectorAll('.arena-group-members');
    assert.equal(groups[0].dataset.members,String(a));
    assert.equal(groups[1].dataset.members,String(b));
    assert.equal(groups[0].style.getPropertyValue('--member-columns'),String(Math.min(3,a)));
    assert.equal(groups[1].style.getPropertyValue('--member-columns'),String(Math.min(3,b)));
    assert.match(host.text,new RegExp(a+'v'+b));
    assert.equal(host.querySelectorAll('.arena-life').length,2);
    const heroes=host.querySelectorAll('.arena-hero');
    assert.equal(heroes[0].dataset.frame,'ember');
    assert.equal(heroes[a].dataset.frame,'ember');
    if(a>=2)assert.equal(heroes[1].dataset.frame,'frost');
    if(a>=3)assert.equal(heroes[2].dataset.frame,'void');
    assert.equal(host.querySelectorAll('.arena-unconfigured').length,0);
    const root=host.children[0];
    arena.render(host,null,{...game,sides:[game.sides[0],{...game.sides[1],life:10}]},saved,id=>id);
    assert.equal(host.children[0],root);
    assert.match(host.text,/♥ 10 PV/);
  }
});

test('free for all keeps three, four or five individual framed profiles and life totals',()=>{
  const {arena,host}=setup();
  for(const count of [3,4,5]){
    const sides=Array.from({length:count},(_,i)=>({members:[{id:'p'+i,name:'Player '+i}],initial:20,life:20-i}));
    const saved=Object.fromEntries(sides.map(s=>[s.members[0].id,{archetype:'custom',frame:'frost'}]));
    arena.render(host,null,{id:'ffa',format:'ffa',sides},saved,id=>id);
    assert.equal(host.querySelector('.arena-group-grid').dataset.format,'ffa');
    assert.equal(host.querySelector('.arena-group-grid').dataset.sides,String(count));
    assert.equal(host.querySelector('.arena-group-grid').style.getPropertyValue('--side-columns'),String(count));
    assert.equal(host.querySelectorAll('.arena-versus').length,0);
    assert.equal(host.querySelectorAll('.arena-group-side').length,count);
    assert.equal(host.querySelectorAll('.arena-hero').length,count);
    assert.equal(host.querySelectorAll('.arena-life').length,count);
    for(const hero of host.querySelectorAll('.arena-hero'))assert.equal(hero.dataset.frame,'frost');
  }
});

test('free for all uses one equal-width row and has no grid-span exceptions',()=>{
  const css=fs.readFileSync(require('node:path').join(__dirname,'../app/static/live-arena.css'),'utf8');
  assert.match(css,/\.arena-group-grid\[data-format=ffa\]\s*\{\s*grid-template-columns:repeat\(var\(--side-columns,3\),minmax\(0,1fr\)\)/);
  assert.ok(!css.includes('.arena-group-grid[data-format=ffa][data-sides="5"]>.arena-group-side:nth-child(4)'));
});

test('scheduled and live support display STS without a duplicate percentage panel',()=>{
  const {arena,host}=setup();
  for(const current of [null,game]){
    arena.render(host,market,current,{},id=>id);
    assert.equal(host.querySelectorAll('.arena-community-card').length,0);
    assert.match(host.text,/STS sostiene Bruno!/);
    assert.equal(host.querySelector('.arena-community').hidden,false);
  }
});

test('direct betting quotes follow player IDs and update without replacing live portraits',()=>{
  const {arena,host}=setup();
  const calls=[];
  const betting={enabled:true,select:(...args)=>calls.push(args)};
  const quoted={...market,quotes:[180,220],betting_open:true};
  arena.render(host,quoted,null,{},id=>id,false,false,betting);
  assert.doesNotMatch(host.text,/Panoramica puntate|Scopri dove punta STS/);
  const details=host.querySelector('.arena-details');
  assert.equal(details.open,false);
  assert.ok(details.querySelector('.arena-pool'));
  assert.ok(details.querySelector('.arena-recent'));
  assert.equal(details.querySelector('.arena-bet-target'),null);
  let choices=host.querySelectorAll('.arena-bet-target');
  assert.match(choices[0].text,/^1,80×$/);
  assert.equal(choices[0].disabled,false);
  choices[0].onclick();
  assert.equal(calls[0][0],market.id);
  assert.equal(calls[0][1],'a');
  assert.equal(calls[0][2],choices[0]);
  arena.render(host,quoted,game,{},id=>id,false,false,betting);
  choices=host.querySelectorAll('.arena-bet-target');
  assert.match(choices[0].text,/^2,20×$/);
  assert.equal(choices[0].querySelector('.arena-hero-quote').textContent,'2,20×');
  assert.match(choices[1].text,/^1,80×$/);
  choices[0].onclick();
  assert.equal(calls[1][1],'b');
  arena.render(host,{...quoted,quotes:[195,205]},game,{},id=>id,false,false,betting);
  assert.equal(host.querySelectorAll('.arena-bet-target')[0],choices[0]);
  assert.match(choices[0].text,/2,05×/);
  arena.render(host,quoted,game,{},id=>id,false,true,betting);
  assert.equal(choices[0].disabled,true);
  assert.equal(choices[0].onclick,null);
  assert.equal(choices[0].querySelector('.arena-hero-quote').textContent,'—');
  arena.render(host,{...quoted,betting_open:false},game,{},id=>id,false,false,betting);
  assert.equal(choices[0].disabled,true);
  arena.render(host,quoted,game,{},id=>id,false,false,{...betting,enabled:false});
  assert.equal(choices[0].disabled,true);
  arena.render(host,null,game,{},id=>id,false,false,betting);
  assert.equal(host.querySelector('.arena-hero-quote').hidden,true);
  assert.equal(host.querySelector('.arena-bet-target').disabled,true);
});

test('all summoner combinations share a registered head, eyes and the selected outfit',()=>{
  const {arena}=setup();
  let count=0;
  for(const hair of Object.keys(arena.layerOptions.hair))
  for(const eyes of Object.keys(arena.layerOptions.eyes))
  for(const robe of Object.keys(arena.layerOptions.robe))
  for(const scarf of Object.keys(arena.layerOptions.scarf))
  for(const theme of Object.keys(arena.themes))
  for(const frame of Object.keys(arena.frames)){
    const card=arena.portrait('a','Anna',{a:{hair,eyes,robe,scarf,theme,frame}},0);
    const art=card.querySelector('.summoner-stack');
    const layers=art.children.map(n=>n.dataset.layer);
    assert.deepEqual(layers,['base',eyes!=='natural'&&'eyes-'+eyes,robe!=='none'&&'robe-'+robe,
      scarf!=='none'&&'scarf-'+scarf,'hair-'+hair].filter(Boolean));
    const left=parseFloat(art.style.getPropertyValue('--iris-left'));
    const right=parseFloat(art.style.getPropertyValue('--iris-right'));
    assert.equal(left+right,100);
    assert.ok(left>42 && left<43);
    assert.equal(art.style.getPropertyValue('--iris'),arena.eyeColors[eyes]);
    assert.equal(art.style.getPropertyValue('--energy'),arena.themes[theme]);
    assert.equal(art.dataset.theme,theme);
    for(const layer of art.children.flatMap(n=>n.children.length?n.children:[n]).filter(n=>/^(base|robe-|scarf-)/.test(n.dataset.layer))){
      const size=layer.style.getPropertyValue('background-size');
      const position=layer.style.getPropertyValue('background-position');
      assert.match(size,/^[0-9.]+% [0-9.]+%$/);
      assert.match(position,/^[-0-9.]+% [-0-9.]+%$/);
      if(layer.dataset.layer.startsWith('scarf-'))assert.match(layer.style.getPropertyValue('clip-path'),/^inset/);
    }
    assert.equal(card.dataset.frame,frame);
    count++;
  }
  assert.equal(count,32400);
});

test('editor previews locked items, resets and only sends available combinations with CSRF',async()=>{
  const {arena}=setup();
  const events={},nodes={},requests=[];
  class Control extends Node {
    addEventListener(type,fn){this[type]=fn}
    showModal(){this.open=true}
    close(){this.open=false}
    get controls(){return [this,...this.children.flatMap(n=>n.controls||[])]}
  }
  const document={
    addEventListener(type,fn){events[type]=fn},
    createElement:tag=>new Control(tag),
    getElementById:id=>nodes[id],
    dispatchEvent(event){this.updated=event.detail}
  };
  const button=nodes['arena-summoner-open']=new Control('button');
  const dialog=nodes['arena-summoner-dialog']=new Control('dialog');
  const options={};
  for(const [key,value] of Object.entries(arena.settings('a',{})))options[key]={[value]:{available:true}};
  options.hair.long={available:true};
  options.hair.wild={available:false,achievement:'Rivincita'};
  const fetch=async(url,request)=>{
    assert.equal(url,'/api/player/summoner');
    if(request.method==='PUT'){
      requests.push(request);
      return {ok:true,json:async()=>JSON.parse(request.body)};
    }
    return {ok:true,json:async()=>({viewer:{id:'a',name:'Ada',csrf:'csrf'},options})};
  };
  const source=fs.readFileSync('app/static/fantasy-shell.js','utf8');
  vm.runInNewContext(source,{window:{ManaLiveArena:arena},document,location:{pathname:'/profilo/a'},fetch,
    CustomEvent:class{constructor(type,init){this.detail=init.detail}}});
  events.DOMContentLoaded();
  await new Promise(resolve=>setImmediate(resolve));
  button.click();
  const form=dialog.children[1], submit=()=>form.onsubmit({preventDefault(){}});
  const save=form.controls.find(n=>n.type==='submit');
  const pick=hair=>{
    for(const n of form.controls)if(n.name==='summoner-hair')n.checked=n.value===hair;
    form.input();
    assert.equal(form.children[0].querySelector('.summoner-stack').children.at(-1).dataset.layer,'hair-'+hair);
  };
  for(const key of ['wild','high']){
    pick(key);
    assert.equal(save.disabled,true);
    await submit();
    assert.equal(requests.length,0);
    form.controls.find(n=>n.textContent==='Ripristina').onclick();
    assert.equal(save.disabled,false);
  }
  pick('long');
  await submit();
  assert.equal(requests.length,1);
  assert.equal(requests[0].headers['X-Player-CSRF'],'csrf');
  assert.equal(document.updated.hair,'long');
  assert.equal(dialog.open,false);
});

test('Grimorio updates life below each portrait in side order and retains the scheduled portraits and quotes',()=>{
  const {arena,host}=setup(true);
  const match={...market,quotes:[200,163],totals:[0,40]};
  const outfits={a:{hair:'short'},b:{frame:'void',hair:'braided',robe:'crimson'}};
  arena.render(host,match,null,outfits,id=>id);
  assert.equal(host.querySelector('.arena-versus').text,'vs');
  assert.match(host.text,/Anna.*2,00×.*vs.*Bruno.*1,63×/);
  const check=values=>{
    assert.deepEqual(host.querySelectorAll('.arena-life').map(n=>n.textContent),values);
    const first=host.querySelector('.arena-hero');
    assert.equal(first.dataset.frame,'void');
    assert.equal(first.querySelector('.summoner-stack').children.at(-1).dataset.layer,'hair-braided');
    assert.equal(first.querySelector('.arena-hero-quote').textContent,'1,63×');
  };
  arena.render(host,match,game,outfits,id=>id);
  check(['♥ 17 PV','♥ 20 PV']);
  const next={...game,sides:game.sides.map((s,i)=>({...s,life:i?34:0}))};
  arena.render(host,match,next,outfits,id=>id);
  check(['♥ 0 PV','♥ 34 PV']);
});

test('locked price stays visible after betting, even when odds change',()=>{
  const {arena,host}=setup();
  const paid={...market,quotes:[175,240],own:{selection:'a',multiplier:210}};
  arena.render(host,paid,null,{},id=>id);
  const buttons=host.querySelectorAll('.arena-bet-target');
  assert.equal(buttons[0].text,'2,10×');
  assert.equal(buttons[0].dataset.chosen,'true');
  assert.ok(buttons.every(b=>b.disabled));
});

test('team quotes use the team representative and refresh without life changes',()=>{
  const {arena,host}=setup();
  const calls=[];
  const betting={enabled:true,select:(market,id)=>calls.push(id)};
  const team={format:'team',sides:[{members:[{id:'c',name:'Carla'},{id:'a',name:'Anna'}],life:20},game.sides[0]]};
  const draw=quotes=>arena.render(host,{...market,quotes},team,{},id=>id,false,false,betting);
  draw([165,210]);
  const buttons=host.querySelectorAll('.arena-bet-target');
  assert.equal(buttons.length,2);
  buttons[0].onclick();
  assert.deepEqual(calls,['a']);
  draw([190,null]);
  assert.equal(buttons[0].text,'1,90×');
  assert.equal(buttons[1].disabled,true);
});
