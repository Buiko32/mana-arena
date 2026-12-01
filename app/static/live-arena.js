(() => {
  'use strict';
  const themes = {viola:'#bd79ff', turchese:'#47e1e2', rosso:'#ff787d', oro:'#f5c46b', verde:'#75dba3'};
  const gemHue = {viola:0, turchese:300, rosso:95, oro:145, verde:210};
  const archetypes = {arcano:'Mago arcano', custode:'Custode', ombra:'Signore delle ombre', elementale:'Elementalista', 'arcano-m':'Mago arcano · uomo', 'custode-m':'Mago delle maree · uomo', 'arcano-f':'Maga arcana · donna', 'elementale-f':'Elementalista · donna', custom:'Evocatore personalizzato'};
  const newArt = new Set(['arcano-m','custode-m','arcano-f','elementale-f']);
  const artPath = archetype => newArt.has(archetype) ? '/static/fantasy/'+archetype+'.webp' : '/static/live-art/'+(Object.hasOwn(archetypes,archetype)&&archetype!=='custom'?archetype:'arcano')+'.webp';
  const layerOptions = {
    hair:{none:'Rasato',short:'Corti spettinati',long:'Lunghi mossi',ponytail:'Coda argentata',wild:'Ribelli',waves:'Onde lunghe',high:'Coda alta',crown:'Corona ramata',curly:'Ricci neri',braided:'Treccia platino'},
    eyes:{natural:'Naturali',violet:'Viola',cyan:'Ciano',green:'Verdi',gold:'Dorati',red:'Rossi'},
    robe:{none:'Tunica semplice',arcane:'Abito arcano',crimson:'Mantello cremisi'},
    scarf:{none:'Nessuna',violet:'Sciarpa viola',cyan:'Sciarpa ciano'}
  };
  const tiles = ['base','hair-short','hair-long','hair-ponytail','hair-wild','hair-waves','hair-high','hair-crown','hair-curly','hair-braided','robe-arcane','robe-crimson','scarf-violet','scarf-cyan','eyes-violet','eyes-cyan'];
  const layerDefaults = {hair:'short',eyes:'natural',robe:'arcane',scarf:'none'};
  function layerSettings(saved={}) {
    return Object.fromEntries(Object.keys(layerOptions).map(key=>[key,Object.hasOwn(layerOptions[key],saved[key])?saved[key]:layerDefaults[key]]));
  }
  function layerImage(key, hue=0) {
    const index=tiles.indexOf(key);
    const image=el('span',undefined,'summoner-layer');
    image.dataset.layer=key;
    image.style.setProperty('--tile-x',(index%4*100/3)+'%');
    image.style.setProperty('--tile-y',(Math.floor(index/4)*100/3)+'%');
    if(hue)image.style.setProperty('--layer-hue',hue+'deg');
    return image;
  }
  function avatarArt(s) {
    if(s.archetype!=='custom'){
      const image=el('img');
      image.src=artPath(s.archetype);image.alt='';image.decoding='async';return image;
    }
    const art=el('div',undefined,'summoner-stack');
    art.setAttribute('aria-hidden','true');
    const config=layerSettings(s);
    art.append(layerImage('base'));
    if(config.eyes!=='natural'){
      const hue={green:-55,gold:-135,red:175}[config.eyes]||0;
      art.append(layerImage(config.eyes==='violet'?'eyes-violet':'eyes-cyan',hue));
    }
    if(config.robe!=='none')art.append(layerImage('robe-'+config.robe));
    if(config.scarf!=='none')art.append(layerImage('scarf-'+config.scarf));
    if(config.hair!=='none')art.append(layerImage('hair-'+config.hair));
    return art;
  }
  const frames = {oro:'#d8ad67', argento:'#b9cbda', ossidiana:'#77718f'};
  const fmt = new Intl.NumberFormat('it-IT');
  const el = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  const n = value => Math.max(0, Number(value) || 0);
  const number = value => fmt.format(n(value));
  const memory = new Map();
  const scenes = new WeakMap();
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  function settings(id, summoners, index=0) {
    const saved = summoners?.[id] || {};
    return {name: saved.name || '', archetype: Object.hasOwn(archetypes,saved.archetype) ? saved.archetype : index ? 'custode-m' : 'arcano-m',
      theme: Object.hasOwn(themes,saved.theme) ? saved.theme : index ? 'turchese' : 'viola', frame: Object.hasOwn(frames,saved.frame) ? saved.frame : 'oro', ...layerSettings(saved)};
  }
  function portrait(id, name, summoners, index, life, live=false) {
    const s = settings(id, summoners, index);
    const card = el('div', undefined, 'arena-hero');
    card.style.setProperty('--energy', themes[s.theme]);
    card.style.setProperty('--frame', frames[s.frame]);
    card.dataset.archetype = s.archetype;
    card.dataset.theme = s.theme;
    card.dataset.frame = s.frame;
    card.style.setProperty('--gem-hue', gemHue[s.theme]+'deg');
    const art = el('div', undefined, 'arena-hero-art');
    card.dataset.cutout = newArt.has(s.archetype) || s.archetype==='custom' ? 'true' : 'false';
    const configured=!!summoners?.[id];
    if(live&&!configured){
      const fallback=el('div',name.trim().split(/\s+/).slice(0,2).map(part=>part[0]||'').join('').toUpperCase(),'arena-unconfigured');
      fallback.setAttribute('aria-label','Evocatore non personalizzato');
      art.append(fallback);
    }else art.append(avatarArt(s));
    const caption = el('div', undefined, 'arena-hero-caption');
    const emblem = el('span', undefined, 'arena-hero-emblem');
    emblem.setAttribute('aria-hidden', 'true');
    const identity = el('div', undefined, 'arena-hero-identity');
    identity.append(el('strong', live ? name : s.name || name), el('small', live ? (configured ? s.name || archetypes[s.archetype] : 'Non personalizzato') : s.name ? name + ' · ' + archetypes[s.archetype] : archetypes[s.archetype]));
    caption.append(emblem, identity);
    if (Number.isFinite(life)) {
      const meter=el('div',undefined,'arena-vitality');
      const value=el('span','♥ '+life+' PV','arena-life');
      const bar=el('span',undefined,'arena-life-track');
      const fill=el('span',undefined,'arena-life-fill');
      bar.append(fill);meter.append(value,bar,el('span',undefined,'arena-life-delta'));
      caption.append(meter);
    }
    card.append(art, caption);
    return card;
  }
  function burst(host, index, delta) {
    if (motion.matches || document.hidden || !delta) return;
    const count = Math.min(20, 3 + Math.ceil(Math.sqrt(delta)));
    const tray = host.querySelector('.arena-particles');
    if (!tray) return;
    const target = host.querySelectorAll('.arena-hero')[index];
    if (!target) return;
    const vitality=target.querySelector('.arena-vitality');
    if(vitality){
      const layer=el('span',undefined,'arena-support-confetti');
      layer.setAttribute('aria-hidden','true');
      for(let i=0;i<12;i++){
        const piece=el('i');
        const angle=i*Math.PI/6;
        piece.style.setProperty('--dx',Math.round(Math.cos(angle)*45)+'px');
        piece.style.setProperty('--dy',Math.round(Math.sin(angle)*35)+'px');
        piece.style.setProperty('--turn',(i%2?1:-1)*220+'deg');
        piece.style.setProperty('--delay',(i%3)*25+'ms');
        piece.style.setProperty('--confetti',['#f8da8e','#bf86ff','#55dfdf','#ff8e9c'][i%4]);
        layer.append(piece);
      }
      layer.addEventListener('animationend',event=>{if(event.target===layer)layer.remove();});
      vitality.append(layer);
    }
    const notice=target.querySelector('.arena-bet-delta');
    if(notice){
      notice.textContent='+'+number(delta)+' Mana';
      delete target.dataset.manaBurst;
      void target.offsetWidth;
      target.dataset.manaBurst='true';
    }
    const stage = tray.getBoundingClientRect();
    const hero = target.getBoundingClientRect();
    const dx = hero.left + hero.width / 2 - (stage.left + stage.width / 2);
    const dy = hero.top + hero.height * .45 - (stage.bottom - stage.height * .03);
    for (let i=0;i<count;i++) {
      const gem = el('span', undefined, 'arena-gem');
      gem.style.setProperty('--end-x', dx + 'px');
      gem.style.setProperty('--end-y', dy + 'px');
      gem.style.setProperty('--mid-x', dx * .45 + 'px');
      gem.style.setProperty('--mid-y', dy * .7 - 20 + 'px');
      gem.style.setProperty('--spread', (i % 5 - 2) * 11 + 'px');
      gem.style.setProperty('--delay', (i * 34) + 'ms');
      gem.style.setProperty('--energy', target.style.getPropertyValue('--energy') || themes.viola);
      gem.style.setProperty('--gem-hue', target.style.getPropertyValue('--gem-hue') || '0deg');
      tray.append(gem);
      gem.addEventListener('animationend', () => gem.remove(), {once:true});
    }
  }
  // A scene is retained by its host. Polling updates numeric nodes, not artwork.
  function updateLife(hero, side, previous, animate) {
    const value=hero.querySelector('.arena-life'), fill=hero.querySelector('.arena-life-fill');
    if(!value||!fill)return;
    const life=side.life;
    value.textContent='♥ '+life+' PV';
    value.setAttribute('aria-label',life+' punti vita');
    fill.style.width=Math.max(0,Math.min(100,life/Math.max(1,side.initial||20)*100))+'%';
    hero.dataset.defeated=String(life<=0);
    if(animate&&Number.isFinite(previous)&&previous!==life&&!motion.matches){
      const delta=hero.querySelector('.arena-life-delta');
      delta.textContent=(life>previous?'+':'')+(life-previous);
      delete hero.dataset.lifeChange;
      void hero.offsetWidth;
      hero.dataset.lifeChange=life>previous?'gain':'loss';
    }
  }
  function ambient(hero, share, total, stale) {
    const flow=hero.querySelector('.arena-ambient');
    const count=!stale&&total>0&&share>0&&!motion.matches?Math.min(8,Math.max(1,Math.ceil(share*8))):0;
    if(flow.dataset.count===String(count))return;
    flow.dataset.count=String(count);
    const pieces=[];
    for(let i=0;i<count;i++){
      const piece=el('span',undefined,'arena-ambient-gem');
      piece.style.setProperty('--drift',((i*37)%85-42)+'px');
      piece.style.setProperty('--lane',((i*23+10)%80)+'%');
      piece.style.setProperty('--phase',(-i*.59)+'s');
      piece.style.setProperty('--duration',(3.2+i%3*.45)+'s');
      pieces.push(piece);
    }
    flow.replaceChildren(...pieces);
  }
  function createScene(ids,names,game,summoners) {
    const panel=el('section',undefined,'arena-preview-panel arena-overview');
    const heading=el('header',undefined,'arena-panel-heading');
    const kicker=el('span',game?'PARTITA IN CORSO':'IN PROGRAMMA','arena-kicker');
    heading.append(kicker,el('h3','Panoramica puntate'),
      el('p',game?'Segui il sostegno di STS in diretta.':'Scopri dove punta STS.','arena-subtitle'));
    panel.append(heading);
    const stage=el('div',undefined,'arena-stage');
    const heroes=ids.map((id,i)=>portrait(id,names[i],summoners,i,game?.sides[i].life,!!game));
    const choices=heroes.map((hero,i)=>{
      const identity=hero.querySelector('.arena-hero-identity');
      const name=identity.querySelector('strong');
      const button=el('button',undefined,'arena-bet-target');
      button.type='button';
      button.disabled=true;
      button.dataset.liveSelection=ids[i];
      const quote=el('span',undefined,'arena-hero-quote');
      quote.hidden=true;
      name.replaceWith(button);
      button.append(name,quote);
      return {button,quote};
    });
    const particles=el('div',undefined,'arena-particles');particles.setAttribute('aria-hidden','true');
    const versus=el('span','VS','arena-versus');
    stage.append(heroes[0],versus,heroes[1],particles);
    if(game){
      heroes.forEach(hero=>{
        const flow=el('div',undefined,'arena-ambient');flow.setAttribute('aria-hidden','true');
        const notice=el('span',undefined,'arena-bet-delta');notice.setAttribute('aria-hidden','true');
        hero.append(flow,notice);
      });
    }else panel.append(stage);
    const summary=el('div',undefined,'arena-pool');
    const poolAmount=el('strong',undefined,'arena-pool-value');
    const crystal=el('img',undefined,'arena-pool-crystal');crystal.src='/static/live-art/fragment.webp';crystal.alt='';
    const poolValue=el('span',undefined,'arena-pool-number');
    const poolCount=el('small');poolAmount.append(crystal,poolValue);
    summary.append(el('span','Frammenti in gioco'),poolAmount,poolCount);panel.append(summary);
    const stats=el('div',undefined,'arena-distribution'),bar=el('div',undefined,'arena-distribution-bar');
    bar.setAttribute('role','img');
    const statNodes=ids.map((id,i)=>{
      const side=el('div',undefined,'arena-distribution-side'), color=themes[settings(id,summoners,i).theme];
      side.style.setProperty('--energy',color);
      const pct=el('strong'),detail=el('small'),part=el('span');
      side.append(pct,el('span',names[i]),detail);stats.append(side);bar.append(part);
      return {pct,detail,part,color};
    });
    const predictionText=el('p',undefined,'arena-stale arena-prediction');
    const communityText=el('p',undefined,'arena-community'),staleText=el('p','Dati non aggiornati · ultimo valore ricevuto','arena-stale');
    panel.append(stats,bar,predictionText,communityText,staleText);
    const recent=el('details',undefined,'arena-recent');recent.open=!game;
    const rows=el('ul');recent.append(el('summary','Ultime puntate'),rows);
    panel.append(recent);
    let root=panel, badge, marketStatus, audience;
    if(game){
      const battle=el('section',undefined,'arena-battle');
      const liveHeading=el('header',undefined,'arena-battle-heading');
      badge=el('span','● LIVE','arena-live-badge');
      marketStatus=el('span',undefined,'arena-market-status');
      audience=el('span',undefined,'arena-audience');
      liveHeading.append(badge,el('strong','Partita in corso'),marketStatus,audience);battle.append(liveHeading,stage);
      battle.className+=' arena-compact-battle';
      const support=el('section',undefined,'arena-battle-support arena-compact-support');
      // Keep exactly one visible set of scores and community support in a live duel.
      support.append(summary,stats,bar);
      support.append(communityText,staleText,recent);
      battle.append(support);
      root=battle;
    }
    return {root,heroes,choices,poolValue,poolCount,bar,statNodes,predictionText,communityText,staleText,recent,rows,badge,marketStatus,audience,life:[],recentKey:null,totalsKey:null};
  }
  function renderGroup(host, game, summoners, stale) {
    const structure=JSON.stringify(['group',game.id,game.format,game.sides.map((side,i)=>side.members.map(member=>[member.id,member.name,!!summoners?.[member.id],settings(member.id,summoners,i%2)]))]);
    let scene=scenes.get(host);
    if(!scene||scene.structure!==structure||host.children[0]!==scene.root){
      const root=el('section',undefined,'arena-battle arena-group-battle');
      const heading=el('header',undefined,'arena-battle-heading');
      const badge=el('span','● LIVE','arena-live-badge');
      const audience=el('span',undefined,'arena-audience');
      const formatLabel=game.format==='team'?game.sides.map(side=>side.members.length).join('v'):'Tutti contro tutti · '+game.sides.length;
      heading.append(badge,el('strong',formatLabel),audience);
      root.append(heading);
      const grid=el('div',undefined,'arena-group-grid');
      grid.dataset.sides=String(game.sides.length);
      grid.dataset.format=game.format;
      if(game.format==='ffa')grid.style.setProperty('--side-columns',String(game.sides.length));
      const teams=game.sides.map((side,i)=>{
        const card=el('section',undefined,'arena-group-side');
        card.dataset.members=String(side.members.length);
        const energy=themes[settings(side.members[0].id,summoners,i%2).theme];
        card.style.setProperty('--energy',energy);
        const title=el('h4',game.format==='team'?'Squadra '+(i+1):side.members[0].name,'arena-group-title');
        const score=el('div',undefined,'arena-vitality');
        const value=el('span',undefined,'arena-life');
        const track=el('span',undefined,'arena-life-track');
        track.append(el('span',undefined,'arena-life-fill'));
        score.append(value,track,el('span',undefined,'arena-life-delta'));
        const portraits=el('div',undefined,'arena-group-members');
        portraits.dataset.members=String(side.members.length);
        portraits.style.setProperty('--member-columns',String(Math.min(3,side.members.length)));
        side.members.forEach(member=>portraits.append(portrait(member.id,member.name,summoners,i%2,undefined,true)));
        card.append(title,score,portraits);grid.append(card);return card;
      });
      root.append(grid,el('p','Puntate non previste per questa modalità.','arena-group-note'));
      scene={root,structure,teams,badge,audience,life:[]};
      scenes.set(host,scene);host.replaceChildren(root);
    }
    const key=JSON.stringify([game.sides.map(s=>[s.life,s.initial]),game.spectators,stale,motion.matches]);
    if(scene.key===key)return;
    scene.key=key;
    game.sides.forEach((side,i)=>updateLife(scene.teams[i],side,scene.life[i],!stale));
    scene.life=game.sides.map(s=>s.life);
    scene.badge.textContent=stale?'● DATI IN PAUSA':'● LIVE';
    scene.badge.dataset.stale=String(stale);
    scene.audience.hidden=!Number.isInteger(game.spectators)||stale;
    scene.audience.textContent=Number.isInteger(game.spectators)?number(game.spectators)+(game.spectators===1?' scheda in visione':' schede in visione'):'';
  }
  function render(host, market, game, summoners, nameFor, stale=false, marketStale=stale, betting=null) {
    if(game&&(game.format==='team'||game.format==='ffa')){
      renderGroup(host,game,summoners,stale);return;
    }
    // All duels have a cinematic scene, even guest games without a betting market.
    if(!game&&market?.players?.length!==2){host.replaceChildren();scenes.delete(host);delete host.dataset.key;return;}
    if(game&&game.sides?.length!==2){host.replaceChildren();scenes.delete(host);delete host.dataset.key;return;}
    const ids=game?game.sides.map((s,i)=>s.members[0].id||'guest:'+i):market.players;
    const indexes=ids.map(id=>market?.players?.indexOf(id)??-1);
    const hasMarket=!!market&&indexes.every(i=>i>=0);
    if(!game&&!hasMarket){host.replaceChildren();scenes.delete(host);return;}
    const names=ids.map((id,i)=>game?.sides[i].members[0].name||market?.names?.[indexes[i]]||nameFor(id));
    const totals=indexes.map(i=>hasMarket?n(market.totals?.[i]):0);
    const counts=indexes.map(i=>hasMarket?n(market.counts?.[i]):0);
    const total=totals[0]+totals[1],pct=total?Math.round(totals[0]*100/total):0;
    const percentages=total?[pct,100-pct]:[0,0];
    const structure=JSON.stringify([!!game,game?.id||market?.id,ids,names,ids.map((id,i)=>[!!summoners?.[id],settings(id,summoners,i)])]);
    let scene=scenes.get(host);
    if(!scene||scene.structure!==structure||host.children[0]!==scene.root){
      const open=scene?.recent?.open??!game;
      scene=createScene(ids,names,game,summoners);scene.structure=structure;scene.recent.open=open;
      scenes.set(host,scene);host.replaceChildren(scene.root);
    }
    if(hasMarket)scene.root.dataset.liveMarket=market.id;
    else delete scene.root.dataset.liveMarket;
    scene.choices.forEach(({button,quote},i)=>{
      const value=hasMarket&&!marketStale?market.quotes?.[indexes[i]]:undefined;
      const formatted=Number.isFinite(value)?(value/100).toLocaleString('it-IT',{minimumFractionDigits:2,maximumFractionDigits:2})+'×':'—';
      const enabled=hasMarket&&!stale&&!marketStale&&market.betting_open!==false&&Number.isFinite(value)&&!!betting?.enabled;
      quote.hidden=!hasMarket;
      quote.textContent=hasMarket?'Quota '+formatted:'';
      button.disabled=!enabled;
      button.toggleAttribute('data-bet-market',hasMarket);
      button.setAttribute('aria-label',enabled?'Punta su '+names[i]+', quota '+formatted:names[i]+(hasMarket?', quota '+formatted+', puntata non disponibile':''));
      button.onclick=enabled?()=>betting.select(market.id,ids[i],button):null;
    });
    const key=JSON.stringify([hasMarket,market?.id,totals,counts,market?.recent,market?.betting_open,game?.sides.map(s=>[s.life,s.initial]),game?.prediction,game?.spectators,stale,marketStale,motion.matches]);
    if(scene.key===key)return;
    scene.key=key;
    const previous=hasMarket?memory.get(market.id):null;
    if(hasMarket&&!marketStale&&!stale){
      memory.set(market.id,Object.fromEntries(market.players.map((id,i)=>[id,n(market.totals?.[i])])));
      if(memory.size>200)memory.delete(memory.keys().next().value);
    }
    if(game){
      game.sides.forEach((side,i)=>{
        updateLife(scene.heroes[i],side,scene.life[i],!stale);
        ambient(scene.heroes[i],total?totals[i]/total:0,total,stale||marketStale);
      });
      scene.life=game.sides.map(s=>s.life);
      scene.badge.textContent=stale?'● DATI IN PAUSA':'● LIVE';
      scene.badge.dataset.stale=String(stale);
      scene.marketStatus.textContent=marketStale?'Puntate non aggiornate':!hasMarket?'Puntate non disponibili':market.betting_open===false?'Puntate chiuse':'Puntate aperte';
      scene.audience.hidden=!Number.isInteger(game.spectators)||stale;
      scene.audience.textContent=Number.isInteger(game.spectators)?number(game.spectators)+(game.spectators===1?' scheda in visione':' schede in visione'):'';
    }
    scene.staleText.hidden=!(stale||marketStale);
    scene.predictionText.hidden=!game?.prediction;
    scene.predictionText.textContent=game?.prediction?'Stima di vittoria: '+names.map((name,i)=>name+' '+game.prediction[i]+'%').join(' · '):'';
    const totalsKey=JSON.stringify([hasMarket,totals,counts]);
    if(scene.totalsKey!==totalsKey){
      scene.totalsKey=totalsKey;
      scene.poolValue.textContent=hasMarket?number(total):'—';
      scene.poolCount.textContent=hasMarket?number(counts[0]+counts[1])+((counts[0]+counts[1])===1?' puntata totale':' puntate totali'):'Puntate non disponibili per questo incontro';
      scene.bar.setAttribute('aria-label',hasMarket?names.map((name,i)=>name+' '+percentages[i]+'%').join(', '):'Puntate non disponibili');
      scene.statNodes.forEach(({pct,detail,part,color},i)=>{
        pct.textContent=hasMarket?percentages[i]+'%':'—';
        detail.textContent=hasMarket?number(totals[i])+' frammenti · '+number(counts[i])+(counts[i]===1?' puntata':' puntate'):'Nessun mercato';
        part.style.width=(total?percentages[i]:50)+'%';part.style.background=total?color:'#51465f';
      });
      const leader=totals[0]===totals[1]?null:totals[0]>totals[1]?0:1;
      const message=!hasMarket?'Puntate non disponibili':!total?'Nessuna puntata registrata':leader===null?'Sostegno in equilibrio':'STS sostiene '+names[leader]+'!';
      scene.communityText.textContent=message;
      scene.communityText.hidden=false;
    }
    const recentKey=JSON.stringify([hasMarket,market?.recent]);
    if(scene.recentKey!==recentKey){
      scene.recentKey=recentKey;
      scene.recent.hidden=!!game&&!hasMarket;
      const rows=[];
      for(const bet of hasMarket?market.recent||[]:[]){
        const i=ids.indexOf(bet.selection);if(i<0)continue;
        const row=el('li');row.append(el('span',bet.name||'Spettatore'),el('strong','✦ '+number(bet.amount)),el('span','→ '+names[i]));rows.push(row);
      }
      scene.rows.replaceChildren(...(rows.length?rows:[el('li',hasMarket?'Nessuna puntata.':'Mercato non disponibile.')]));
      if(game)scene.recent.children[0].textContent='Ultime puntate'+(rows.length?' · '+rows.length:'');
    }
    if(game&&previous&&!stale&&!marketStale)ids.forEach((id,i)=>burst(host,i,Math.max(0,totals[i]-n(previous[id]))));
  }
  window.ManaLiveArena = {render,settings,portrait,artPath,avatarArt,layerOptions,archetypes,themes,frames,clear:()=>memory.clear()};
})();