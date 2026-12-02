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
    const button=get('arena-summoner-open'), mana=get('fantasy-mana');
    const viewer=profile?.viewer;
    const viewedId=location.pathname.split('/')[2];
    const ownProfile=!!button && !!viewer && (!viewedId || viewedId===encodeURIComponent(viewer.id));
    if(button)button.hidden=!enabled || !ownProfile;
    if(mana){
      mana.hidden=!viewer || !enabled;
      if(viewer){
        const amount=new Intl.NumberFormat('it-IT').format(viewer.balance ?? 0);
        const label=amount+' frammenti';
        mana.firstElementChild.textContent=label;
        mana.title=label;
        const visibleAmount=get('fantasy-mana-amount');
        if(visibleAmount){
          visibleAmount.hidden=!ownProfile;
          visibleAmount.textContent=amount;
        }
      }
    }
    if(!ownProfile || !enabled)return;
    const avatar=get('fantasy-summoner-avatar');
    const settings=arena().settings(viewer.id,{[viewer.id]:profile.summoner});
    const artKey=JSON.stringify(settings);
    if(avatar.dataset.artKey!==artKey){
      const art=arena().avatarArt(settings);art.id='fantasy-summoner-avatar';
      art.classList.add('fantasy-avatar-art');art.dataset.artKey=artKey;avatar.replaceWith(art);
    }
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
    if(!viewer||!dialog||dialog.open||get('arena-summoner-open').hidden)return;
    const saved=arena().settings(viewer.id,{[viewer.id]:profile.summoner || {archetype:'custom'}});
    const heading=el('h3','Personalizza evocatore');heading.id='arena-summoner-title';
    const form=el('form'), sample=el('div',undefined,'fantasy-editor-preview');
    const fields=el('div',undefined,'summoner-editor-fields');
    const label=el('label','Nome evocatore'), name=el('input');
    name.maxLength=40;name.value=saved.name;name.placeholder=viewer.name;
    label.append(name);fields.append(label);form.append(sample,fields);
    function choice(label,options,value) {
      const field=el('label',label), select=el('select');
      for(const [id,title] of Object.entries(options)){const option=el('option',title);option.value=id;select.append(option);}
      select.value=value;field.append(select);fields.append(field);return select;
    }
    const archetype=choice('Aspetto evocatore',{custom:arena().archetypes.custom,...arena().archetypes},saved.archetype);
    const modular=el('div',undefined,'summoner-editor-options');
    const layerInputs={};
    const labels={hair:'Capelli',eyes:'Colore occhi',robe:'Vestiti',scarf:'Sciarpa'};
    const eyeColors={natural:'#785237',violet:'#b584ff',cyan:'#40d5e5',green:'#56d680',gold:'#f9c84e',red:'#fa5860'};
    for(const [key,options] of Object.entries(arena().layerOptions)){
      const group=el('fieldset',undefined,'summoner-option-group');
      group.append(el('legend',labels[key]));
      const grid=el('div',undefined,'summoner-option-grid');
      layerInputs[key]=[];
      for(const [value,title] of Object.entries(options)){
        const option=el('label',undefined,'summoner-option');
        const radio=el('input');radio.type='radio';radio.name='summoner-'+key;radio.value=value;radio.checked=saved[key]===value;
        layerInputs[key].push(radio);
        option.append(radio);
        if(key==='eyes'){
          const swatch=el('span',undefined,'summoner-eye-swatch');
          swatch.style.background=eyeColors[value];option.append(swatch);
        } else {
          const preview={...saved,archetype:'custom',hair:'none',eyes:'natural',robe:'none',scarf:'none',[key]:value};
          if(key==='hair')preview.robe='arcane';
          option.append(arena().avatarArt(preview));
        }
        option.append(el('span',title));grid.append(option);
      }
      group.append(grid);modular.append(group);
    }
    fields.append(modular);
    const theme=choice('Colore energia',Object.fromEntries(Object.keys(arena().themes).map(v=>[v,v])),saved.theme);
    const frame=choice('Cornice',Object.fromEntries(Object.keys(arena().frames).map(v=>[v,v])),saved.frame);
    const values=()=>({name:name.value,archetype:archetype.value,theme:theme.value,frame:frame.value,
      ...Object.fromEntries(Object.entries(layerInputs).map(([key,inputs])=>[key,inputs.find(input=>input.checked)?.value||saved[key]]))});
    const draw=()=>{
      modular.hidden=archetype.value!=='custom';
      sample.replaceChildren(arena().portrait(viewer.id,viewer.name,{[viewer.id]:values()},0));
    };
    form.addEventListener('input',draw);draw();
    const status=el('p','','arena-form-status');status.setAttribute('role','status');
    const save=el('button','Salva evocatore','button primary');save.type='submit';
    const cancel=el('button','Annulla','button quiet');cancel.type='button';cancel.onclick=()=>dialog.close();
    const actions=el('div',undefined,'summoner-editor-actions');actions.append(save,cancel);fields.append(status,actions);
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