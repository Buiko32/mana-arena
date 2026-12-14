(() => {
  'use strict';
  const names = ('Bulbasaur Ivysaur Venusaur Charmander Charmeleon Charizard Squirtle Wartortle Blastoise Caterpie Metapod Butterfree Weedle Kakuna Beedrill Pidgey Pidgeotto Pidgeot Rattata Raticate Spearow Fearow Ekans Arbok Pikachu Raichu Sandshrew Sandslash Nidoran♀ Nidorina Nidoqueen Nidoran♂ Nidorino Nidoking Clefairy Clefable Vulpix Ninetales Jigglypuff Wigglytuff Zubat Golbat Oddish Gloom Vileplume Paras Parasect Venonat Venomoth Diglett Dugtrio Meowth Persian Psyduck Golduck Mankey Primeape Growlithe Arcanine Poliwag Poliwhirl Poliwrath Abra Kadabra Alakazam Machop Machoke Machamp Bellsprout Weepinbell Victreebel Tentacool Tentacruel Geodude Graveler Golem Ponyta Rapidash Slowpoke Slowbro Magnemite Magneton Farfetch’d Doduo Dodrio Seel Dewgong Grimer Muk Shellder Cloyster Gastly Haunter Gengar Onix Drowzee Hypno Krabby Kingler Voltorb Electrode Exeggcute Exeggutor Cubone Marowak Hitmonlee Hitmonchan Lickitung Koffing Weezing Rhyhorn Rhydon Chansey Tangela Kangaskhan Horsea Seadra Goldeen Seaking Staryu Starmie Mr. Mime Scyther Jynx Electabuzz Magmar Pinsir Tauros Magikarp Gyarados Lapras Ditto Eevee Vaporeon Jolteon Flareon Porygon Omanyte Omastar Kabuto Kabutops Aerodactyl Snorlax Articuno Zapdos Moltres Dratini Dragonair Dragonite Mewtwo Mew').split(' ');
  function artwork(n){
    const img=document.createElement('img');
    img.alt=names[n-1];
    img.width=img.height=128;
    img.src='/static/partners/'+n+'.png';
    return img;
  }
  function showPartner(name,n){
    const el=dialog('Il Pokémon di '+name,'');
    el.querySelector('p').append(artwork(n));
    action(el,'Nascondi',()=>el.close());
    el.showModal();
    const hide=()=>el.close();
    const timer=setTimeout(hide,10000);
    document.addEventListener('visibilitychange',hide);
    el.addEventListener('close',()=>{
      clearTimeout(timer);
      document.removeEventListener('visibilitychange',hide);
    });
  }
  async function call(path,csrf,body={}){
    const res=await fetch('/api/shop/'+path,csrf?{method:'POST',headers:{'Content-Type':'application/json','X-Player-CSRF':csrf},body:JSON.stringify(body)}:{cache:'no-store'});
    const result=await res.json();
    if(!res.ok)throw Object.assign(Error(result.detail?.message||result.detail||'Operazione non riuscita.'),{status:res.status});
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
  function picker(name,offer,refresh,authorizing=false){
    return new Promise(resolve=>{
      const el=dialog(authorizing?'Autorizza per '+name:'Scegli il tuo Pokémon',
        authorizing?'Tocca il Pokémon che hai scelto al primo accesso.':name+', scegli in privato una delle immagini disponibili. Ti servirà per usare il tuo inventario su altri telefoni.');
      const list=document.createElement('div');
      // Start on the title so no image appears preselected.
      const heading=el.querySelector('h2');
      heading.tabIndex=-1;
      heading.autofocus=true;
      list.className='partner-list trio';
      const footer=el.querySelector('.partner-actions');
      el.insertBefore(list,footer);
      let selected;
      action(el,'Annulla',()=>el.close());
      const confirmChoice=!authorizing?action(el,'Conferma scelta',()=>{
        if(!selected)return;
        resolve(selected);el.close();
      }):null;
      function display(numbers){
        list.replaceChildren();
        selected=null;
        if(confirmChoice){
          confirmChoice.disabled=true;
          confirmChoice.className='button primary';
        }
        for(const n of numbers){
          const btn=document.createElement('button');
          btn.type='button';
          btn.append(artwork(n));
          if(!authorizing)btn.setAttribute('aria-pressed','false');
          btn.onclick=()=>{
            if(authorizing){resolve(n);el.close();return;}
            for(const other of list.children)other.setAttribute('aria-pressed',String(other===btn));
            selected=n;
            confirmChoice.disabled=false;
          };
          list.append(btn);
        }
      }
      display(offer);
      const timer=refresh&&setInterval(async()=>{
        if(document.hidden)return;
        try{
          const next=await refresh();
          if(el.open && next.join()!==offer.join()){
            offer=next;
            display(next);
            el.querySelector('p').textContent='Disponibilità aggiornata. Scegli una delle immagini rimaste.';
          }
        }catch(error){
          if(el.open&&[403,409].includes(error.status)){el.close();alert(error.message);}
        }
      },10000);
      el.onclose=()=>{clearInterval(timer);resolve(null);};
      el.showModal();
    });
  }
  async function welcome(name,getOffer,save,live=false){
    const proceed=await new Promise(resolve=>{
      const el=dialog('È arrivato l’Emporio Arcano!',name+', ora puoi spendere i frammenti di mana in potenziamenti per dadi, Elo e missioni. Le scorte tornano ogni lunedì.');
      action(el,'Più tardi',()=>el.close());
      action(el,'Scegli il tuo Pokémon',()=>{resolve(true);el.close();}).className='button primary';
      el.onclose=()=>resolve(false);
      el.showModal();
    });
    return proceed && selectPartner(name,getOffer,save,live);
  }
  async function selectPartner(name,getOffer,save,live=false){
    for(;;){
      let offer;
      try{offer=await getOffer();}
      catch(error){alert(error.message);return false;}
      const n=await picker(name,offer,live?getOffer:null);
      if(!n)return false;
      try{await save(n);return true;}
      catch(error){
        alert(error.message);
        if(error.status!==409)return false;
      }
    }
  }
  async function challenge(pid,game){
    const session=await call('status');
    if(!session.enabled||!session.csrf)throw Error('Emporio chiuso o sessione scaduta.');
    const options=await call('challenge',session.csrf,{player:pid,game});
    return {options,verify:async number=>
      (await call('authorize',session.csrf,{player:pid,game,number})).ticket};
  }
  async function authorize(pid,name,game){
    const {options,verify}=await challenge(pid,game);
    const n=await picker(name,options,null,true);
    if(!n)return null;
    return verify(n);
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
        showPartner(info.name,n);
      }catch(err){alert(err.message);}
    };
    host.append(btn);
  }
  function enroll(info,direct=false){
    return (direct?selectPartner:welcome)(info.name,()=>call('choices',info.csrf),number=>call('choose',info.csrf,{number}),true);
  }
  window.ShopPartner={artwork,challenge,picker,welcome,selectPartner,authorize,reminder,call,showPartner,enroll};
  if(location.pathname==='/segnavita'){
    window.addEventListener('DOMContentLoaded',async()=>{
      try{
        const info=await call('status');
        if(info.player&&!info.enrolled&&!document.querySelector('.life-playing,dialog[open]'))await enroll(info);
      }catch{ /* The base counter remains available offline. */ }
    });
  }
})();
