// Isolated adapter. No requests to the shop, player or game APIs.
(() => {
  'use strict';
  const items=JSON.parse(document.getElementById('demo-items').textContent);
  const state={items,balance:500,rank:6,owner_name:'Ada · Prova',player:'ada',trusted:true,
    missions:[{key:'five',title:'Cinque scintille',target:5}],events:[],reset:Date.now()+306000000};
  for(const key of ['reroll','double','triple'])items[key].qty=1;
  const bruno={plus:1,reroll:1};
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
      const owners={ada:'Ada',bruno:'Bruno'};
      if(action==='options'){
        const ada={};
        for(const [k,v] of Object.entries(items))if(v.qty&&v.group!=='Missioni')ada[k]=v.qty;
        return {available:{ada,bruno:Object.fromEntries(Object.entries(bruno).filter(([,qty])=>qty))},owners};
      }
      const results={ada:{},bruno:{}};
      for(const [id,keys] of Object.entries(options.choices)){
        for(const k of keys){
          if(id==='ada')consume(k);
          else bruno[k]--;
          results[id][k]=Array.from({length:({reroll:1,double:1,triple:2})[k]||0},die);
        }
      }
      update();
      return {owners,results};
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
  const roll=$('#roll'), dice=[...document.querySelectorAll('.lab-dice canvas')];
  const life=$('#life'), tray=$('.life-dice-dialog'), table=$('.life-table-shell');
  const status=$('#live-status'), back=$('#back-table');
  const players=['Ada','Bruno'];
  function newGame(){
    table.querySelector('.life-table').replaceChildren();
    status.textContent='Duello di prova';
    roll.textContent='Tira i dadi';
    tray.querySelector('[role=status]').textContent='Entrambi i dadi sono pronti.';
    dice.forEach(c=>{
      ArenaDie.paint(c,20);
      c.nextElementSibling.textContent='—';
    });
    players.forEach(name=>{
      const seat=document.createElement('article');
      seat.className='life-side';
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
        status.textContent=standing.length===2?'Duello di prova':standing.length?standing[0].textContent+' vince':'Parità';
      }
      minus.onclick=()=>change(-1);
      plus.onclick=()=>change(1);
      undo.onclick=()=>change(0);
      table.querySelector('.life-table').append(seat);
    });
  }
  newGame();
  $('#restart').onclick=()=>{if(confirm('Riportare entrambi a 20 vite?'))newGame();};
  $('#open-roll').onclick=()=>{
    table.inert=true;
    tray.hidden=false;
    roll.focus();
  };
  back.onclick=()=>{tray.hidden=true;table.inert=false;$('#open-roll').focus();};
  roll.onclick=async()=>{
    const values=[die(),die()];
    const game={sides:players.map(name=>({name,members:[{id:name.toLowerCase(),name}]})),rolls:{values}};
    roll.disabled=back.disabled=true;
    const label=$('#life [role=status]');
    label.textContent='Lancio in corso…';
    await Promise.all(dice.map((canvas,i)=>ArenaDie.launch(canvas,values[i])));
    values.forEach((v,i)=>dice[i].nextElementSibling.textContent=v);
    label.textContent='Scegli dopo il lancio.';
    ArenaBonuses.choose(game,$('#life'),()=>{},()=>{
      label.textContent=values[0]===values[1]?'Parità. Ripeti il tiro.':(values[0]>values[1]?'Ada':'Bruno')+' inizia la partita.';
      if(life.classList.contains('life-playing'))status.textContent=label.textContent;
      roll.disabled=back.disabled=false;
      roll.textContent='Nuova prova';
    });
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
    back.hidden=table.hidden=!live;
    tray.hidden=live&&!roll.disabled;
    table.inert=live&&!tray.hidden;
    if(current==='benvenuto')$('#welcome').click();
    if(current==='emporio')$('[data-shop]').click();
  }
  update();
  window.addEventListener('hashchange',route);
  window.addEventListener('DOMContentLoaded',route);
})();
