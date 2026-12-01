(() => {
  'use strict';
  const key = 'mana-arena:live-preview';
  let enabled = false, profile = null, generation = 0, pending = false;
  try { enabled = localStorage.getItem(key) === '1'; } catch {}
  const root = document.documentElement;
  root.toggleAttribute('data-fantasy-ui', enabled);
  const el = (tag,text,cls) => {const node=document.createElement(tag);if(text!==undefined)node.textContent=text;if(cls)node.className=cls;return node;};
  const get = id => document.getElementById(id);
  const arena = () => window.ManaLiveArena;
  function paint() {
    const button=get('arena-summoner-open'), avatar=get('fantasy-summoner-avatar'), name=get('fantasy-summoner-name'), mana=get('fantasy-mana');
    if (!button || !mana) return;
    const viewer=profile?.viewer;
    button.hidden=!viewer;
    mana.hidden=!viewer || !enabled;
    if(!viewer) return;
    const settings=arena().settings(viewer.id,{[viewer.id]:profile.summoner});
    name.textContent=settings.name||viewer.name||'Evocatore';
    avatar.src=arena().artPath(settings.archetype);
    mana.textContent=new Intl.NumberFormat('it-IT').format(viewer.balance||0)+' Frammenti';
    button.title='Personalizza il tuo evocatore';
  }
  async function load() {
    const seq=++generation;
    pending=true;
    try {
      const response=await fetch('/api/player/summoner',{cache:'no-store'});
      if (!response.ok) throw Error();
      const next=await response.json();
      if(seq===generation) {profile=next;paint();}
    } catch {if(seq===generation){profile=null;paint();}}
    finally {if(seq===generation)pending=false;}
  }
  function syncMarket(markets) {
    if(pending) return;
    if(!markets?.viewer){profile=null;paint();return;}
    if(profile?.viewer?.id!==markets.viewer.id){load();return;}
    profile={viewer:{...profile.viewer,...markets.viewer},summoner:markets.summoners?.[markets.viewer.id]||null};
    paint();
  }
  function changeTheme(value) {
    enabled=value;
    root.toggleAttribute('data-fantasy-ui',enabled);
    try {localStorage.setItem(key, enabled?'1':'0');} catch {}
    const toggle=get('arena-preview-toggle');
    if(toggle)toggle.checked=enabled;
    paint();
    document.dispatchEvent(new Event('fantasy-theme-changed'));
  }
  function editor() {
    const viewer=profile?.viewer, dialog=get('arena-summoner-dialog');
    if(!viewer||!dialog||dialog.open)return;
    const saved=arena().settings(viewer.id,{[viewer.id]:profile.summoner});
    const heading=el('h3','Personalizza evocatore');heading.id='arena-summoner-title';
    const form=el('form'), sample=el('div',undefined,'fantasy-editor-preview');
    const label=el('label','Nome evocatore'), name=el('input');
    name.maxLength=40;name.value=saved.name;name.placeholder=viewer.name;
    label.append(name);form.append(sample,label);
    function choice(label,options,value) {
      const field=el('label',label), select=el('select');
      for(const [id,title] of Object.entries(options)){const option=el('option',title);option.value=id;select.append(option);}
      select.value=value;field.append(select);form.append(field);return select;
    }
    const archetype=choice('Aspetto evocatore',arena().archetypes,saved.archetype);
    const theme=choice('Colore energia',Object.fromEntries(Object.keys(arena().themes).map(v=>[v,v])),saved.theme);
    const frame=choice('Cornice',Object.fromEntries(Object.keys(arena().frames).map(v=>[v,v])),saved.frame);
    const values=()=>({name:name.value,archetype:archetype.value,theme:theme.value,frame:frame.value});
    const draw=()=>sample.replaceChildren(arena().portrait(viewer.id,viewer.name,{[viewer.id]:values()},0));
    form.addEventListener('input',draw);draw();
    const status=el('p','','arena-form-status');status.setAttribute('role','status');
    const save=el('button','Salva evocatore','button primary');save.type='submit';
    const cancel=el('button','Annulla','button quiet');cancel.type='button';cancel.onclick=()=>dialog.close();
    form.append(status,save,cancel);
    form.onsubmit=async event=>{
      event.preventDefault();
      if(profile?.viewer?.id!==viewer.id){dialog.close();return;}
      save.disabled=true;status.textContent='';
      try {
        const response=await fetch('/api/player/summoner',{method:'PUT',headers:{'Content-Type':'application/json','X-Player-CSRF':viewer.csrf},body:JSON.stringify(values())});
        if(!response.ok)throw Error('Salvataggio non riuscito.');
        dialog.close();await load();document.dispatchEvent(new Event('fantasy-summoner-changed'));
      }catch(error){status.textContent=error.message;}finally{save.disabled=false;}
    };
    dialog.replaceChildren(heading,form);dialog.showModal();
  }
  window.ManaFantasy={get enabled(){return enabled;},syncMarket,refresh:load};
  document.addEventListener('DOMContentLoaded',()=>{
    const toggle=get('arena-preview-toggle');if(!toggle)return;
    toggle.checked=enabled;toggle.addEventListener('change',()=>changeTheme(toggle.checked));
    get('arena-summoner-open')?.addEventListener('click',editor);
    load();
  });
  document.addEventListener('player-identity-changing',()=>{
    generation++;pending=true;profile=null;paint();
    const dialog=get('arena-summoner-dialog');if(dialog?.open)dialog.close();
  });
  for(const name of ['player-identity-changed','player-profile-changed','player-result-saved'])document.addEventListener(name,load);
  window.addEventListener('storage',event=>{if(event.key===key)changeTheme(event.newValue==='1');});
})();