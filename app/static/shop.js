(() => {
  'use strict';
  if(document.body.classList.contains("shop-lab")&&!window.ShopPreview)return;
  const shop = document.createElement('dialog');
  shop.id = 'emporium';
  shop.setAttribute('aria-label','Emporio Arcano');
  document.body.append(shop);
  let data, page='Negozio', group='Tutto', busy=false, timer;
  const money = n => '<span class="mana-fragment-icon" aria-hidden="true"></span> '+n;
  const effects = {
    reroll:'Rilancio', plus:'+2 al tiro', floor:'Minimo 8',
    double:'Migliore di 2', triple:'Migliore di 3',
    risk:'Rischio +10 / −5', win5:'Guadagno +5', win10:'Guadagno +10',
    shield5:'Scudo da 5', shield10:'Scudo da 10',
    balance:'Bonus o scudo', immune:'Nessuna perdita',
    swap:'Sostituisci', extra:'5 partite', carry:'Conserva',
    step:'+1 progresso', pact:'7 vittorie'
  };
  async function api(path='', body){
    if(window.ShopPreview)return window.ShopPreview.api(path,body);
    const res=await fetch('/api/shop'+path,body?{method:'POST',headers:{'Content-Type':'application/json','X-Player-CSRF':data.csrf},body:JSON.stringify(body)}:{cache:'no-store'});
    const result=await res.json();
    if(!res.ok)throw Error(result.detail || 'Operazione non riuscita.');
    return result;
  }
  function card(k,item){
    const buying=page==='Negozio', sold=buying && !item.left;
    if(buying && item.retired)return '';
    if((buying && group!=='Tutto' && group!==item.group)||(!buying && !item.qty))return '';
    const reason=sold?'Esaurito':!data.player?'Accedi per comprare':
      data.rank<=3 && item.group!=='Missioni'?'Riservato fuori podio':
      item.bought>=item.limit?'Limite raggiunto':data.balance<item.price?'Saldo insufficiente':'';
    const targets=(data.missions||[]).filter(m=>!m.completed&&!m.extra&&m.key!=='platinum'&&(k!=='step'||m.target>1));
    const select=['step','swap','carry'].includes(k);
    const action=item.group==='Elo'?'<small>Prima del tiro · Massimo 2 usi Elo a settimana</small>':
      item.group==='Dadi'?'<small>Nel Segnavita dopo il tiro</small>':
      (select?`<select aria-label="Missione"><option value="">Scegli missione</option>${targets.map(m=>`<option value="${m.key}">${m.title}</option>`).join('')}</select>`:'')+`<button data-use="${k}">Attiva</button>`;
    return `<article data-group="${item.group}" class="${sold?'depleted':''}">
      <header><span class="item-art">${window.shopIcon(k)}${buying?'':`<span class="item-qty"><span class="visually-hidden">Posseduti </span>×${item.qty}</span>`}</span><div><small>${item.group} · ${effects[k]}</small><h3>${item.name}</h3></div></header>
      <p>${item.effect}</p>
      ${sold?'<b class="sold">ESAURITO</b>':''}
      ${buying?`<div class="stock"><span>Disponibilità:</span><meter min="0" max="${item.total||1}" low="${item.total*.25}" high="${item.total*.55}" optimum="${item.total||1}" value="${item.left}" aria-label="Disponibilità"></meter><strong>${money(item.price)}</strong></div>
        <small>Limite personale · ${item.bought||0}/${item.limit} a settimana</small>
        <button data-buy="${k}" ${reason?'disabled':''}>${reason||'Acquista'}</button>`:
        action}
    </article>`;
  }
  const tabs=(list,current,key)=>list.map(t=>`<button data-${key}="${t}" aria-pressed="${t===current}">${t}</button>`).join('');
  function render(note=''){
    const reset=new Date(data.reset);
    const scroll=shop.querySelector('.shelf')?.scrollTop||0;
    const cards=Object.entries(data.items).map(([k,item])=>card(k,item)).join('');
    const events=(data.events||[]).map(e=>`<li><small>${new Date(e.created.replace(' ','T')+'Z').toLocaleString('it')}</small> · ${data.items[e.item].name} <b>${e.cost?'−'+e.cost:'Utilizzo'}</b></li>`).join('');
    shop.innerHTML=`<header><h2>Emporio Arcano</h2><strong>${data.player?money(data.balance):'Ospite'}</strong><button data-close aria-label="Chiudi">×</button></header>
      <div class="shop-owner" hidden>Inventario di <bdi></bdi></div>
      <nav>${tabs(['Negozio','Inventario','Movimenti'],page,'page')}</nav>
      <div class="shelf"><div role="status"></div>
      ${page==='Negozio'?`<div class="aisles">${tabs(['Tutto','Dadi','Elo','Missioni'],group,'filter')}</div>
        <p>Al negozio arrivano nuove scorte tra: <b data-clock></b></p>
        ${!data.player?'Accedi al profilo per acquistare.':data.rank<=3?'Sul podio puoi acquistare solo magie delle missioni.':''}`:
        !data.player?'Accedi al profilo per vedere questa sezione.':page==='Inventario'?
        '<p>Su un altro telefono, scegli il tuo Pokémon per autorizzare l’uso dei bonus.</p>':''}
      ${page==='Movimenti'?`<ul>${events||'<li>Nessun movimento in negozio.</li>'}</ul>`:`<section class="wares">${cards||'Nessun oggetto.'}</section>`}</div>`;
    if(data.player){
      const owner=shop.querySelector('.shop-owner');
      owner.hidden=false;
      owner.querySelector('bdi').textContent=data.owner_name;
    }
    shop.querySelector('[role=status]').textContent=note;
    if(!note)shop.querySelector('.shelf').scrollTop=scroll;
    const clock=shop.querySelector('[data-clock]');
    clearInterval(timer);
    if(clock){
      const tick=()=>{const min=Math.max(0,Math.ceil((reset-Date.now())/60000));clock.textContent=[Math.floor(min/1440),String(Math.floor(min%1440/60)).padStart(2,'0'),String(min%60).padStart(2,'0')].join(':');};
      tick();
      timer=setInterval(async()=>{
        tick();
        if(busy||document.hidden)return;
        try{
          const next=await api('/stock');
          if(busy||!shop.open||page!=='Negozio')return;
          if(next.week!==data.week || Object.entries(next.items).some(([k,it])=>it.left!==data.items[k].left||it.total!==data.items[k].total)){
            data=await api();render();
          }
        }catch{clock.textContent='Scorte da aggiornare';}
      },12000);
    }
  }
  async function open(){
    if(!shop.open)shop.showModal();
    shop.innerHTML='<button data-close>Chiudi</button> Caricamento…';
    try{data=await api();render();}catch(e){shop.append(e.message);}
  }
  const link=document.querySelector('[data-shop]');
  let onboarding=false,checked='',fromProfile=location.hash==='#emporio';
  async function refresh(clicked=false){
    if(onboarding)return;

    onboarding=true;
    try{
      if(window.ShopPreview){
        if(clicked && await ShopPreview.enter())await open();
        return;
      }
      const info=await ShopPartner.call('status');
      link.hidden=!info.enabled;
      if(!info.enabled){shop.close();checked='';return;}
      if(shop.open&&data&&info.player!==data.player)shop.close();
      if(!info.player){
        if(clicked||fromProfile){
          alert('Scegli il tuo nome prima di entrare nell’Emporio.');
          document.querySelector('#player-identity')?.focus();
        }
        return;
      }
      if(!info.enrolled){
        shop.close();
        if(!clicked && !fromProfile && (checked===info.player||document.querySelector('dialog[open]')))return;
        checked=info.player;
        const chosen=await ShopPartner.enroll(info,clicked||fromProfile);
        if(!chosen){fromProfile=false;return;}
        clicked=true;
      }
      if(fromProfile){page='Inventario';fromProfile=false;clicked=true;}
      if(clicked)await open();
    }catch(error){if(clicked||document.querySelector('.partner-dialog'))alert(error.message);}
    finally{onboarding=false;}
  }
  link.onclick=e=>{e.preventDefault();refresh(true);};
  if(!window.ShopPreview){
    refresh();
    document.addEventListener('player-identity-changed',()=>{shop.close();refresh();});
    window.addEventListener('focus',()=>refresh());
    setInterval(()=>{if(!document.hidden)refresh();},15000);
  }
  function confirmItem(key,buying){
    const item=data.items[key];
    const dialog=document.createElement('dialog');
    dialog.id='shop-confirm';
    dialog.setAttribute('aria-labelledby','confirm-title');
    dialog.setAttribute('aria-describedby','confirm-effect');
    const verb=buying?'acquisto':'attivazione';
    dialog.innerHTML=`<form method="dialog">
      <button value="cancel" class="receipt-close" aria-label="Chiudi">×</button>
      <small>✦ Emporio Arcano ✦</small>
      ${window.shopIcon(key)}
      <h2 id="confirm-title"></h2>
      <p id="confirm-effect"></p>
      <dl>
        <div><dt>Inventario di</dt><dd><bdi></bdi></dd></div>
        ${buying?`<div><dt>Prezzo</dt><dd>${money(item.price)}</dd></div>
        <div><dt>Saldo attuale</dt><dd>${money(data.balance)}</dd></div>
        <div class="remaining"><dt>Saldo dopo l’acquisto</dt><dd>${money(data.balance-item.price)}</dd></div>`:
        '<div><dt>Quantità da usare</dt><dd>1</dd></div>'}
      </dl>
      <footer>
        <button class="button quiet" value="cancel" autofocus>Annulla</button>
        <button class="button primary" value="confirm">Conferma ${verb}</button>
      </footer>
    </form>`;
    dialog.dataset.group=item.group;
    dialog.querySelector('h2').textContent=item.name;
    dialog.querySelector('p').textContent=item.effect;
    dialog.querySelector('bdi').textContent=data.owner_name;
    document.body.append(dialog);
    return new Promise(resolve=>{
      dialog.onclose=()=>{
        dialog.remove();
        resolve(shop.open&&dialog.returnValue==='confirm');
      };
      dialog.showModal();
    });
  }
  shop.onclose=()=>{
    clearInterval(timer);
    document.querySelector('#shop-confirm')?.close('cancel');
  };
  shop.onclick=async e=>{
    const button=e.target.closest('button');
    if(!button||busy)return;
    const d=button.dataset;
    if('close' in d)return shop.close();
    if(d.page||d.filter){page=d.page||page;group=d.filter||group;render();return;}
    busy=true;
    const status=shop.querySelector('[role=status]');
    try{
      const item=d.buy||d.use, info=data.items[item];
      const select=button.parentElement.querySelector('select');
      if(select&&!select.value)throw Error('Scegli una missione.');
      if(!await confirmItem(item,Boolean(d.buy)))return;
      const ticket=data.trusted?'':await ShopPartner.authorize(data.player,data.owner_name);
      if(!data.trusted&&!ticket)return;
      await api(d.buy?'/buy':'/use',{item,target:select?.value||'',ticket});
      data=await api();render(info.name+(d.buy?' acquistato.':' attivato.'));
      if(!window.ShopPreview)document.dispatchEvent(new Event('player-profile-changed'));
    }catch(error){
      try{data=await api();render(error.message);}
      catch{status.textContent=error.message;status.scrollIntoView();}
    }
    finally{busy=false;}
  };
  window.openShopAdmin=async request=>{
    const host=document.querySelector('#admin-store');
    const {items,enabled,players}=await request('/api/admin/shop');
    host.innerHTML='<div class="shop-admin"><h3>Emporio Arcano</h3><p data-release></p><button type="button" class="button primary" data-switch></button><h3>Laboratorio di prova</h3><p>Saldo, scorte e lanci separati dai dati dei giocatori.</p><div class="lab-links"><a class="button quiet" target="_blank" rel="noopener" href="/organizza/prova/benvenuto">Primo accesso</a><a class="button quiet" target="_blank" rel="noopener" href="/organizza/prova/emporio">Negozio di prova</a><a class="button quiet" target="_blank" rel="noopener" href="/organizza/prova/dadi">Prova i rilanci</a><a class="button quiet" target="_blank" rel="noopener" href="/organizza/prova/live">Segnavita live</a></div><details><summary>Ripristina una scelta dimenticata</summary><select aria-label="Giocatore"></select> <button class="button quiet" type="button" data-reset>Ripristina scelta</button></details></div><h3>Scorte settimanali condivise</h3><p>Le quantità si applicano subito. Gli acquisti già effettuati restano conteggiati.</p><form class="stock-form">'+Object.entries(items).map(([k,v])=>`<label>${v.name}<input type="number" min="0" max="999" required name="${k}" value="${v.total}"></label>`).join('')+'<button class="button primary">Salva scorte</button><output></output></form>';
    host.querySelector('[data-release]').textContent=enabled?'Aperto ai giocatori':'Chiuso ai giocatori';
    const toggle=host.querySelector('[data-switch]');
    toggle.textContent=enabled?'Chiudi Emporio':'Rivela e apri Emporio';
    toggle.onclick=async()=>{
      if(!confirm(enabled?'Sospendere gli acquisti e i nuovi bonus?':'Aprire il negozio e annunciarlo ai giocatori?'))return;
      toggle.disabled=true;
      try{
        await request('/api/admin/shop/release',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled:!enabled})});
        await window.openShopAdmin(request);
        await refresh();
      }catch(err){alert(err.message);toggle.disabled=false;}
    };
    const select=host.querySelector('select');
    for(const player of players)select.add(new Option(player.name,player.id));
    const reset=host.querySelector('[data-reset]');
    reset.disabled=!players.length;
    reset.onclick=async()=>{
      if(!confirm('Chiedere una nuova scelta a '+select.selectedOptions[0].text+'?'))return;
      try{
        await request('/api/admin/shop/partner/'+encodeURIComponent(select.value),{method:'DELETE'});
        checked='';await window.openShopAdmin(request);
      }catch(err){alert(err.message);}
    };
    host.querySelector('form').onsubmit=async e=>{
      e.preventDefault();
      const out=host.querySelector('output');
      try{await request('/api/admin/shop',{method:'PUT',headers:{"Content-Type":"application/json"},body:JSON.stringify(Object.fromEntries(new FormData(e.target)))});out.textContent='Scorte salvate.';}
      catch(err){out.textContent=err.message;}
    };
  };
})();
