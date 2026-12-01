(() => {
  'use strict';
  const themes = {viola:'#bd79ff', turchese:'#47e1e2', rosso:'#ff787d', oro:'#f5c46b', verde:'#75dba3'};
  const gemHue = {viola:0, turchese:300, rosso:95, oro:145, verde:210};
  const archetypes = {arcano:'Mago arcano', custode:'Custode', ombra:'Signore delle ombre', elementale:'Elementalista'};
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
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  function settings(id, summoners, index=0) {
    const saved = summoners?.[id] || {};
    return {name: saved.name || '', archetype: archetypes[saved.archetype] ? saved.archetype : index ? 'custode' : 'arcano',
      theme: themes[saved.theme] ? saved.theme : index ? 'turchese' : 'viola', frame: frames[saved.frame] ? saved.frame : 'oro'};
  }
  function portrait(id, name, summoners, index, life) {
    const s = settings(id, summoners, index);
    const card = el('div', undefined, 'arena-hero');
    card.style.setProperty('--energy', themes[s.theme]);
    card.style.setProperty('--frame', frames[s.frame]);
    card.dataset.archetype = s.archetype;
    card.dataset.theme = s.theme;
    card.style.setProperty('--gem-hue', gemHue[s.theme]+'deg');
    const art = el('div', undefined, 'arena-hero-art');
    const img = el('img');
    img.src = '/static/live-art/' + s.archetype + '.webp';
    img.width = 540;
    img.height = 360;
    img.decoding = 'async';
    img.alt = '';
    art.append(img);
    const caption = el('div', undefined, 'arena-hero-caption');
    const emblem = el('span', undefined, 'arena-hero-emblem');
    emblem.setAttribute('aria-hidden', 'true');
    const identity = el('div', undefined, 'arena-hero-identity');
    identity.append(el('strong', s.name || name), el('small', s.name ? name + ' · ' + archetypes[s.archetype] : archetypes[s.archetype]));
    caption.append(emblem, identity);
    if (Number.isFinite(life)) caption.append(el('span', '♥ ' + life + ' PV', 'arena-life'));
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
  function render(host, market, game, summoners, nameFor, stale=false) {
    if (!market || market.players?.length !== 2) { host.replaceChildren(); delete host.dataset.key; return; }
    const ids = game ? game.sides.map(s=>s.members[0].id) : market.players;
    const indexes = ids.map(id=>market.players.indexOf(id));
    if (indexes.some(i=>i<0)) { host.replaceChildren(); delete host.dataset.key; return; }
    const totals = indexes.map(i=>n(market.totals?.[i]));
    const counts = indexes.map(i=>n(market.counts?.[i]));
    const names = ids.map((id,i)=>game?.sides[i].members[0].name || market.names?.[indexes[i]] || nameFor(id));
    const total = totals[0]+totals[1];
    const pct = total ? Math.round(totals[0]*100/total) : 0;
    const percentages = total ? [pct,100-pct] : [0,0];
    const key = JSON.stringify([market.id,ids,totals,counts,market.recent,ids.map(id=>summoners?.[id]),game?.sides.map(s=>s.life),game?.prediction,stale,names]);
    if (host.dataset.key === key) return;
    host.dataset.key = key;
    const previous = memory.get(market.id);
    const canonical = Object.fromEntries(market.players.map((id,i)=>[id,n(market.totals?.[i])]));
    if (!stale) {
      memory.set(market.id,canonical);
      if (memory.size>200) memory.delete(memory.keys().next().value);
    }
    const panel = el('section',undefined,'arena-preview-panel');
    const heading=el('header',undefined,'arena-panel-heading');
    heading.append(el('span',game?'● LIVE':'IN PROGRAMMA','arena-kicker'),el('h3',game?'Arena in diretta':'Panoramica puntate'));
    panel.append(heading);
    const stage = el('div',undefined,'arena-stage');
    const left=portrait(ids[0],names[0],summoners,0,game?.sides[0].life);
    const right=portrait(ids[1],names[1],summoners,1,game?.sides[1].life);
    const versus=el('span','VS','arena-versus');
    const particles=el('div',undefined,'arena-particles');
    particles.setAttribute('aria-hidden','true');
    stage.append(left,versus,right,particles);
    panel.append(stage);
    const summary=el('div',undefined,'arena-pool');
    const poolAmount = el('strong', number(total), 'arena-pool-value');
    const crystal = el('img', undefined, 'arena-pool-crystal');
    crystal.src = '/static/live-art/fragment.webp';
    crystal.alt = '';
    poolAmount.prepend(crystal);
    summary.append(el('span', 'Frammenti in gioco'),poolAmount,el('small',number(counts[0]+counts[1])+' puntate totali'));
    panel.append(summary);
    const stats=el('div',undefined,'arena-distribution');
    ids.forEach((id,i)=>{
      const side=el('div',undefined,'arena-distribution-side');
      side.style.setProperty('--energy',themes[settings(id,summoners,i).theme]);
      side.append(el('strong',percentages[i]+'%'),el('span',names[i]),el('small',number(totals[i])+' frammenti · '+number(counts[i])+' puntate'));
      stats.append(side);
    });
    const bar=el('div',undefined,'arena-distribution-bar');
    bar.setAttribute('role','img');
    bar.setAttribute('aria-label',names.map((name,i)=>name+' '+percentages[i]+'%').join(', '));
    ids.forEach((id,i)=>{
      const part=el('span');
      part.style.width=(total?percentages[i]:50)+'%';
      part.style.background=total?themes[settings(id,summoners,i).theme]:'#51465f';
      bar.append(part);
    });
    panel.append(stats,bar);
    if (game?.prediction) panel.append(el('p', 'Stima di vittoria (distinta dalle puntate): ' + names.map((name,i)=>name+' '+game.prediction[i]+'%').join(' · '), 'arena-stale'));
    const leader=totals[0]===totals[1]?null:totals[0]>totals[1]?0:1;
    panel.append(el('p',!total?'Nessuna puntata registrata':leader===null?'Sostegno in equilibrio':'La community sostiene '+names[leader], 'arena-community'));
    if (stale) panel.append(el('p','Dati non aggiornati · ultimo valore ricevuto','arena-stale'));
    const recent=el('details',undefined,'arena-recent');
    recent.open = host.querySelector('.arena-recent')?.open || false;
    recent.append(el('summary','Ultime puntate'));
    const rows=el('ul');
    for (const bet of market.recent || []) {
      const i=ids.indexOf(bet.selection);
      if(i<0)continue;
      const row=el('li');
      row.append(el('span',bet.name || 'Spettatore'),el('strong','✦ '+number(bet.amount)),el('span','→ '+names[i]));
      rows.append(row);
    }
    if (!rows.children.length) rows.append(el('li','Nessuna puntata.'));
    recent.append(rows);
    panel.append(recent);
    host.replaceChildren(panel);
    if (game && previous && !stale) ids.forEach((id,i)=>burst(host,i,Math.max(0,totals[i]-n(previous[id]))));
  }
  window.ManaLiveArena = {render,settings,portrait,archetypes,themes,frames,clear:()=>memory.clear()};
})();