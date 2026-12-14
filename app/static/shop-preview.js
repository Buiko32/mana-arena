// Isolated adapter. No requests to the shop, player or game APIs.
(() => {
  'use strict';
  const items=JSON.parse(document.getElementById('demo-items').textContent);
  const state={items,balance:500,rank:6,owner_name:'Ada · Prova',player:'ada',trusted:true,
    missions:[{key:'five',title:'Cinque scintille',target:5}],events:[],reset:Date.now()+306000000};
  for(const key of ['reroll','double','triple','win5','shield5','risk'])items[key].qty=1;
  const eloUses={};
  const bags={bruno:{plus:1,reroll:1,risk:1},clara:{double:1,shield5:1},dario:{plus:1},elena:{triple:1}};
  const $=s=>document.querySelector(s);
  function update(){
    $('#wallet').textContent=state.balance+' frammenti';
    const inventory=$('#lab-inventory');
    inventory.textContent='Ada · ';
    for(const [key,item] of Object.entries(items)){
      if(!item.qty||item.group==='Missioni')continue;
      const badge=document.createElement('span');
      badge.title=item.name;
      badge.setAttribute('role','img');
      badge.setAttribute('aria-label',item.name);
      badge.innerHTML=window.shopIcon(key);
      inventory.append(badge);
    }
    if(!inventory.children.length)inventory.append('Nessun bonus');
  }
  function consume(k){
    if(!items[k].qty)throw Error('Bonus esaurito.');
    items[k].qty--;
    state.events.unshift({item:k,created:new Date().toISOString().slice(0,19)});
  }
  const die=()=>1+Math.floor(Math.random()*20);
  window.ShopPreview={
    enter:()=>partner || enroll(true),
    challenge(id){
      const hint=id==='ada'&&partner?partner:({ada:25,bruno:4,clara:7,dario:1,elena:133})[id];
      const options=[1,4,7,25,133].filter(n=>n!==hint).slice(0,2);
      options.splice(Math.floor(Math.random()*3),0,hint);
      return {hint,options,verify:number=>{
        if(number!==hint)throw Error('Pokémon errato. Riprova.');
        return 'prova';
      }};
    },
    api(path,body){
      if(path==='/buy'){
        const v=items[body.item];
        if(!v.left||v.price>state.balance||v.bought>=v.limit)throw Error('Acquisto non disponibile.');
        state.balance-=v.price;v.qty=(v.qty||0)+1;v.left--;v.bought=(v.bought||0)+1;
        state.events.unshift({item:body.item,created:new Date().toISOString().slice(0,19),cost:v.price});
      }
      if(path==='/use')consume(body.item);
      update();
      return state;
    },
    table(game,action,options){
      const owners=Object.fromEntries(players.map(name=>[name.toLowerCase(),name]));
      if(action==='options'){
        const ada={};
        for(const [k,v] of Object.entries(items))if(v.qty&&v.group!=='Missioni')ada[k]=v.qty;
        const available={ada};
        for(const id of Object.keys(owners)){
          if(id!=='ada')available[id]=Object.fromEntries(Object.entries(bags[id]).filter(([,qty])=>qty));
        }
        for(const id of Object.keys(available)){
          available[id]=Object.keys(available[id]).filter(k=>items[k].group!=='Elo'||(eloUses[id]||0)<2);
        }
        return {available,owners};
      }
      const results={};
      for(const [id,keys] of Object.entries(options.choices)){
        results[id]={};
        for(const k of keys){
          if(action==='elo')eloUses[id]=(eloUses[id]||0)+1;
          if(id==='ada')consume(k);
          else bags[id][k]--;
          results[id][k]=Array.from({length:({reroll:1,double:1,triple:2})[k]||0},die);
        }
      }
      update();
      return action==='elo'?{owners,elo:options.choices}:{owners,results};
    }
  };
  let partner,challenge;
  const notice=$('#benvenuto [role=status]');
  function enroll(direct){
    const offer=new Set();
    while(offer.size<3)offer.add(1+Math.floor(Math.random()*151));
    return (direct?ShopPartner.selectPartner:ShopPartner.welcome)('Ada',()=>[...offer],n=>{
      partner=n;challenge=[...offer];notice.textContent='Scelta salvata solo nella simulazione.';
    });
  }
  $('#welcome').onclick=()=>enroll(false);
  $('#remember').onclick=()=>{if(partner)ShopPartner.showPartner('Ada',partner);else notice.textContent='Avvia prima la scelta.';};
  $('#verify').onclick=async()=>{
    if(!partner){notice.textContent='Avvia prima la scelta.';return;}
    const options=[...challenge];
    for(let i=options.length-1;i>0;i--){
      const j=Math.floor(Math.random()*(i+1));
      [options[i],options[j]]=[options[j],options[i]];
    }
    const selected=await ShopPartner.picker('Ada',options,null,true);
    if(!selected)return;
    notice.textContent=selected===partner?'Autorizzazione riuscita.':'Autorizzazione non concessa.';
  };
  $('#reset-lab').onclick=()=>location.reload();
  const grid=$('.lab-dice'), seats=$('#seats');
  const life=$('#life'), tray=$('.life-dice-dialog'), table=$('.life-table-shell');
  const status=$('#live-status'), back=$('#back-table');
  const roster=['Ada','Bruno','Clara','Dario','Elena'];
  let players, values, remaining, game, eligible;
  function place(el,i){
    const bottom=players.length%2 && i===players.length-1;
    const turn=players.length===2?(i?0:180):bottom?0:i%2?-90:90;
    el.style.setProperty('--table-turn',turn+'deg');
    el.style.setProperty('--table-order',i);
    el.toggleAttribute('data-bottom-seat',!!bottom);
  }
  function newGame(){
    players=roster.slice(0,Number(seats.value));
    const multi=players.length>2;
    const board=table.querySelector('.life-table');
    board.className='life-table life-seating life-seating-'+players.length+(multi?' life-ffa-table':'');
    table.classList.toggle('life-ffa-shell',multi);
    board.replaceChildren();
    status.textContent='Partita di prova';
    resetDice();
    players.forEach((name,i)=>{
      const seat=document.createElement('article');
      seat.className='life-side';
      place(seat,i);
      seat.innerHTML=`<div class="life-side-inner">
        <div class="life-side-heading">${name}</div>
        <div class="life-counter"><button aria-label="Togli una vita a ${name}">−</button>
        <div class="life-total"><strong aria-live="polite">20</strong></div>
        <button aria-label="Aggiungi una vita a ${name}">+</button></div>
        <button class="life-undo" disabled>Annulla</button></div>`;
      const history=[20], total=seat.querySelector('strong');
      const [minus,plus,undo]=seat.querySelectorAll('button');
      function change(delta){
        if(delta)history.push(history.at(-1)+delta);
        else history.pop();
        total.textContent=history.at(-1);
        undo.disabled=history.length===1;
        seat.classList.toggle('defeated',history.at(-1)<=0);
        const standing=table.querySelectorAll('.life-side:not(.defeated) .life-side-heading');
        status.textContent=standing.length>1?'Partita di prova':standing.length?standing[0].textContent+' vince':'Parità';
      }
      minus.onclick=()=>change(-1);
      plus.onclick=()=>change(1);
      undo.onclick=()=>change(0);
      table.querySelector('.life-table').append(seat);
    });
  }
  function resetDice(){
    remaining=players.length;
    values=players.map(()=>null);
    game={sides:players.map(name=>({name,members:[{id:name.toLowerCase(),name}]})),rolls:{values}};
    eligible=players.map((_,i)=>i);
    grid.className='lab-dice life-dice-grid life-seating life-seating-'+players.length+
      (players.length>2?' life-ffa-dice-grid':'');
    grid.replaceChildren();
    players.forEach((name,i)=>{
      const card=document.createElement('div');
      card.className='life-dice-player';
      place(card,i);
      card.innerHTML=`<div class="life-dice-inner">
        <strong class="life-dice-name">${name}</strong>
        <div class="life-die-wrap"><canvas data-die="${i}"></canvas><span data-roll-value="${i}">—</span></div>
        <button data-roll="${i}">Tira D20</button>
        <small aria-live="polite"></small></div>`;
      grid.append(card);
      ArenaDie.paint(card.querySelector('canvas'),20);
      card.querySelector('button').onclick=()=>roll(i);
    });
  }
  function prepare(){
    if(!game.rolls.eloLocked)ArenaBonuses.prepare(game,life,()=>{},()=>{});
  }
  async function roll(i){
    if(!eligible.includes(i))return;
    if(!game.rolls.eloLocked)return;
    if(values[i]!==null)return;
    const card=grid.children[i], button=card.querySelector('button');
    button.disabled=true;
    button.textContent='Lancio…';
    values[i]=die();
    back.disabled=true;
    await ArenaDie.launch(card.querySelector('canvas'),values[i]);
    card.querySelector('[data-roll-value]').textContent=values[i];
    button.textContent='In attesa';
    remaining--;
    if(remaining>0){
      back.disabled=values.filter(v=>v===null).length!==remaining;
      return;
    }
    back.disabled=false;
    if(game.rolls.decided)finishRoll();
    else ArenaBonuses.choose(game,life,()=>{},finishRoll);
  }
  function finishRoll(){
    const high=Math.max(...eligible.map(i=>values[i]));
    const winners=eligible.filter(i=>values[i]===high);
    const tie=winners.length>1;
    eligible=tie?winners:[];
    remaining=eligible.length;
    status.textContent=tie?'Parità · spareggio':players[winners[0]]+' inizia';
    [...grid.children].forEach((el,j)=>{
      const again=eligible.includes(j), button=el.querySelector('[data-roll]');
      el.querySelector('small').textContent=!tie&&j===winners[0]?'Inizi tu':status.textContent;
      button.textContent=again?'Spareggio':'Tiro concluso';
      button.disabled=!again;
      if(again)values[j]=null;
    });
    back.disabled=false;
  }
  newGame();
  seats.onchange=()=>{
    if(table.querySelector('.life-undo:not(:disabled)')&&!confirm('Cambiare i posti e iniziare una nuova partita?')){
      seats.value=players.length;
      return;
    }
    newGame();
  };
  $('#restart').onclick=()=>{if(confirm('Riportare tutti a 20 vite?'))newGame();};
  $('#open-roll').onclick=()=>{
    table.inert=true;
    tray.hidden=false;
    prepare();
    grid.querySelector('button:not(:disabled)')?.focus();
  };
  back.onclick=()=>{
    if(!life.classList.contains('life-playing')){location.hash='live';return;}
    tray.hidden=true;table.inert=false;$('#open-roll').focus();
  };
  function route(){
    const page=(location.hash.slice(1)||location.pathname.split('/').pop());
    const current=['benvenuto','emporio','dadi','live'].includes(page)?page:'benvenuto';
    for(const a of document.querySelectorAll('nav a')){
      const active=a.hash==='#'+current;
      a.setAttribute('aria-current',active?'page':'false');$(a.hash).hidden=!active;
    }
    const live=current==='live';
    $(live?'#live':'#dadi').append(life);
    life.classList.toggle('life-playing',live);
    table.hidden=!live;
    tray.hidden=live&&!back.disabled;
    table.inert=live&&!tray.hidden;
    if(current==='dadi')prepare();
    if(current==='benvenuto')$('#welcome').click();
    if(current==='emporio')$('[data-shop]').click();
  }
  update();
  window.addEventListener('hashchange',route);
  window.addEventListener('DOMContentLoaded',route);
})();
