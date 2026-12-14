(() => {
  'use strict';
  const names = ('Bulbasaur Ivysaur Venusaur Charmander Charmeleon Charizard Squirtle Wartortle Blastoise Caterpie Metapod Butterfree Weedle Kakuna Beedrill Pidgey Pidgeotto Pidgeot Rattata Raticate Spearow Fearow Ekans Arbok Pikachu Raichu Sandshrew Sandslash Nidoran♀ Nidorina Nidoqueen Nidoran♂ Nidorino Nidoking Clefairy Clefable Vulpix Ninetales Jigglypuff Wigglytuff Zubat Golbat Oddish Gloom Vileplume Paras Parasect Venonat Venomoth Diglett Dugtrio Meowth Persian Psyduck Golduck Mankey Primeape Growlithe Arcanine Poliwag Poliwhirl Poliwrath Abra Kadabra Alakazam Machop Machoke Machamp Bellsprout Weepinbell Victreebel Tentacool Tentacruel Geodude Graveler Golem Ponyta Rapidash Slowpoke Slowbro Magnemite Magneton Farfetch’d Doduo Dodrio Seel Dewgong Grimer Muk Shellder Cloyster Gastly Haunter Gengar Onix Drowzee Hypno Krabby Kingler Voltorb Electrode Exeggcute Exeggutor Cubone Marowak Hitmonlee Hitmonchan Lickitung Koffing Weezing Rhyhorn Rhydon Chansey Tangela Kangaskhan Horsea Seadra Goldeen Seaking Staryu Starmie Mr. Mime Scyther Jynx Electabuzz Magmar Pinsir Tauros Magikarp Gyarados Lapras Ditto Eevee Vaporeon Jolteon Flareon Porygon Omanyte Omastar Kabuto Kabutops Aerodactyl Snorlax Articuno Zapdos Moltres Dratini Dragonair Dragonite Mewtwo Mew').split(' ');
  const number=n=>'#'+String(n).padStart(3,'0');
  async function call(path,csrf,body={}){
    const res=await fetch('/api/shop/'+path,csrf?{method:'POST',headers:{'Content-Type':'application/json','X-Player-CSRF':csrf},body:JSON.stringify(body)}:{cache:'no-store'});
    const result=await res.json();
    if(!res.ok)throw Error(result.detail?.message||result.detail||'Operazione non riuscita.');
    return result;
  }
  function dialog(title,description){
    const el=document.createElement('dialog');
    el.className='partner-dialog';
    el.setAttribute('aria-label',title);
    el.innerHTML='<small>✦　MANA ARENA　✦</small><h2></h2><p></p><div class="partner-actions"></div>';
    el.querySelector('h2').textContent=title;
    el.querySelector('p').textContent=description;
    el.addEventListener('close',()=>el.remove());
    document.body.append(el);
    return el;
  }
  function action(el,label,fn){
    const btn=document.createElement('button');
    btn.type='button';btn.className='button quiet';btn.textContent=label;btn.onclick=fn;
    el.querySelector('.partner-actions').append(btn);
    return btn;
  }
  function picker(name,offer){
    return new Promise(resolve=>{
      const el=dialog(offer?'Scegli il tuo Pokémon':'Autorizza per '+name,
        offer?name+', scegli in privato uno dei tre. Ti servirà per usare il tuo inventario su altri telefoni.':
        'Tocca il Pokémon che hai scelto al primo accesso.');
      const list=document.createElement('div');
      list.className='partner-list'+(offer?' trio':'');
      const footer=el.querySelector('.partner-actions');
      if(!offer){
        const search=document.createElement('input');
        search.type='search';search.placeholder='Cerca per nome o numero';search.autocomplete='off';
        search.setAttribute('aria-label',search.placeholder);
        search.oninput=()=>{
          for(const btn of list.children)btn.hidden=!btn.textContent.toLowerCase().includes(search.value.trim().toLowerCase());
        };
        el.insertBefore(search,footer);
      }
      el.insertBefore(list,footer);
      for(const n of offer||names.map((_,i)=>i+1)){
        const btn=document.createElement('button');
        btn.type='button';
        btn.innerHTML='<small>'+number(n)+'</small> '+names[n-1];
        btn.onclick=()=>{
          if(offer&&!confirm('Confermi '+names[n-1]+' per '+name+'?'))return;
          resolve(n);el.close();
        };
        list.append(btn);
      }
      action(el,'Annulla',()=>el.close());
      el.onclose=()=>resolve(null);
      el.showModal();
    });
  }
  async function welcome(name,getOffer,save){
    const proceed=await new Promise(resolve=>{
      const el=dialog('È arrivato l’Emporio Arcano!',name+', ora puoi spendere i frammenti di mana in potenziamenti per dadi, Elo e missioni. Le scorte tornano ogni lunedì.');
      action(el,'Più tardi',()=>el.close());
      action(el,'Scegli il tuo Pokémon',()=>{resolve(true);el.close();}).className='button primary';
      el.onclose=()=>resolve(false);
      el.showModal();
    });
    if(!proceed)return false;
    const n=await picker(name,await getOffer());
    if(!n)return false;
    await save(n);
    return true;
  }
  async function authorize(pid,name,game){
    const session=await call('status');
    if(!session.enabled||!session.csrf)throw Error('Emporio chiuso o sessione scaduta.');
    const n=await picker(name);
    if(!n)return null;
    return (await call('authorize',session.csrf,{player:pid,game,number:n})).ticket;
  }
  function reminder(host,info){
    if(!info.trusted){
      host.textContent='Il Pokémon è visibile solo nella sessione della prima scelta. Se non hai più accesso, chiedi il ripristino a chi organizza.';
      return;
    }
    const btn=document.createElement('button');
    btn.className='button quiet';btn.textContent='Mostra il mio Pokémon';
    btn.onclick=async()=>{
      try{
        const n=await call('reminder',info.csrf);
        const el=dialog('Il Pokémon di '+info.name,number(n)+' · '+names[n-1]);
        action(el,'Nascondi',()=>el.close());
        el.showModal();
        setTimeout(()=>el.close(),10000);
        document.addEventListener('visibilitychange',()=>el.close(),{once:true});
      }catch(err){alert(err.message);}
    };
    host.append(btn);
  }
  function enroll(info){
    return welcome(info.name,()=>call('choices',info.csrf),number=>call('choose',info.csrf,{number}));
  }
  window.ShopPartner={picker,welcome,authorize,reminder,call,names,enroll};
  if(location.pathname==='/segnavita'){
    window.addEventListener('DOMContentLoaded',async()=>{
      try{
        const info=await call('status');
        if(info.player&&!info.enrolled&&!document.querySelector('.life-playing,dialog[open]'))await enroll(info);
      }catch{ /* The base counter remains available offline. */ }
    });
  }
})();
