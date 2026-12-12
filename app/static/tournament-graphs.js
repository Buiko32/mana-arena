'use strict';

window.createTournamentGraphs = function createTournamentGraphs({$, $$, esc, avatar, savedPlayer}) {
  function bracketRoundTitle(round,total){
    const remaining=Math.round(2 ** (total-round+1));
    const labels={2:'Finale',4:'Semifinali',8:'Quarti',16:'Ottavi',32:'Sedicesimi',64:'Trentaduesimi'};
    return labels[remaining]||`Turno ${round}`;
  }
  function graphPlayerRow(player,games,match,side,feeders=[]){
    let name=player?.name;
    if(!name&&match.placeholder&&feeders[side])name=`Vincente turno ${feeders[side].round} · tavolo ${feeders[side].slot+1}`;
    if(!name&&match.status==='bye'&&side===1)name='Bye';
    if(!name)name=match.placeholder?'Attesa':'Slot vuoto';
    const won=Boolean(player&&match.winnerId===player.id);
    const forfeited=match.result===(side===0?'p1_forfeit':'p2_forfeit');
    const score=player?(match.status==='pending'||match.status==='bye'||match.status==='void'||match.apiMatch?.score_unknown?'—':games):'';
    return `<div class="graph-player-row ${won?'is-winner':''} ${player?.id===savedPlayer()?'is-me':''} ${forfeited?'is-forfeit':''}"${player?.name?` title="${esc(player.name)}"`:''}>${player?avatar(player.name,player.photo_url,player.avatar_hue,player.avatar_color):'<span class="graph-avatar-placeholder" aria-hidden="true">·</span>'}<span class="graph-player-name">${esc(name)}</span><span class="graph-score">${esc(score)}</span></div>`;
  }
  function graphMatchStatus(match,people){
    if(match.status==='void')return 'Annullato';
    if(match.status==='bye')return `Avanza ${people.get(match.apiMatch?.p1)?.name||'il partecipante'}`;
    if(match.status==='forfeit-p1')return `Forfait di ${people.get(match.apiMatch?.p1)?.name||'P1'}`;
    if(match.status==='forfeit-p2')return `Forfait di ${people.get(match.apiMatch?.p2)?.name||'P2'}`;
    if(match.status==='complete')return match.winnerId?`Vince ${people.get(match.winnerId)?.name||'il vincitore'}`:'Concluso';
    return match.placeholder?'Da disputare':'In attesa';
  }
  function renderGraphMatch(match,people,{scope='public',tournament=null,feeders=match.feeders||[],heading=''}={}){
    const apiMatch=match.apiMatch;
    const allowAction=scope==='admin'&&tournament?.status==='active'&&match.matchId&&match.status!=='void'&&match.status!=='bye'&&Boolean(apiMatch?.result);
    const selected=Boolean(match.containsSelectedPlayer);
    return `<article class="graph-match-card ${esc(match.status)} ${selected?'in-player-path':''} ${match.selectedPlayerOutcome==='lost'?'path-loss':''}" data-graph-key="${esc(match.key)}"${match.matchId?` data-real-match="${esc(match.matchId)}"`:''}><div class="graph-match-heading"><span>${heading||`Turno ${esc(match.round)} · Tavolo ${esc(apiMatch?.table??match.slot+1)}`}</span>${match.placeholder?'<span class="badge">Previsto</span>':''}</div>${graphPlayerRow(match.p1,match.p1Games,match,0,feeders)}${graphPlayerRow(match.p2,match.p2Games,match,1,feeders)}<div class="graph-match-footer"><span>${esc(graphMatchStatus(match,people))}</span>${allowAction?`<button type="button" class="button ${apiMatch?.result?'quiet':'secondary'} small-button" data-result="${esc(match.matchId)}">${apiMatch?.result?'Correggi':'Registra esito'}</button>`:''}</div></article>`;
  }
  function renderEliminationGraph(model,tournament,scope,people){
    if(!model.capacity)return '<p class="muted">Nessun incontro.</p>';
    const edgeKeys=model.edges.map(edge=>({from:`r${edge.from.round}s${edge.from.slot}`,to:`r${edge.to.round}s${edge.to.slot}`}));
    const headerHeight=64;
    const columns=model.rounds.map(column=>{
      const title=bracketRoundTitle(column.round,model.totalRounds);
      const cards=column.matches.map(match=>{
        const feeders=match.round===1?[]:[{round:match.round-1,slot:match.slot*2},{round:match.round-1,slot:match.slot*2+1}];
        return renderGraphMatch(match,people,{scope,tournament,feeders,heading:match.placeholder?`Incontro ${match.slot+1}`:`Tavolo ${esc(match.apiMatch?.table??match.slot+1)}`});
      }).join('');
      return `<section class="elimination-column" style="left:${(column.round-1)*324}px"><h4>${title}</h4>${cards}</section>`;
    }).join('');
    const width=model.totalRounds*324-64;
    return `<div class="graph-scroll" role="region" aria-label="Tabellone a eliminazione diretta" tabindex="0"><p class="graph-scroll-hint">Scorri per seguire il tabellone</p><div class="elimination-canvas graph-canvas" data-graph-canvas data-bracket-capacity="${model.capacity}" data-graph-edges="${esc(JSON.stringify(edgeKeys))}" style="width:${width}px"><svg class="graph-connectors" aria-hidden="true" focusable="false"></svg>${columns}</div></div>`;
  }
  function renderProgressionGraph(model,tournament,scope,people,selectedPlayerId){
    if(!model.totalRounds)return '<p class="muted">I turni appariranno all’avvio del torneo.</p>';
    const edgeKeys=model.path.edges.map(edge=>({from:`match-${edge.from}`,to:`match-${edge.to}`}));
    const columns=model.rounds.map(round=>`<section class="progression-column"><h4>Turno ${esc(round.round)}</h4>${round.matches.map(match=>renderGraphMatch(match,people,{scope,tournament,heading:`Tavolo ${esc(match.apiMatch?.table??match.slot??'—')}`})).join('')}</section>`).join('');
    return `<div class="graph-scroll progression-scroll" role="region" aria-label="Progressione dei turni" tabindex="0"><p class="graph-scroll-hint">${selectedPlayerId?'Percorso del giocatore evidenziato':'Scorri per consultare turni e tavoli'}</p><div class="progression-canvas graph-canvas" data-graph-canvas data-graph-edges="${esc(JSON.stringify(edgeKeys))}"><svg class="graph-connectors" aria-hidden="true" focusable="false"></svg>${columns}</div></div>`;
  }
  let scheduled = false;
  function scheduleGraphConnections() {
    if (scheduled) return;
    scheduled = true;
    requestAnimationFrame(() => {
      scheduled = false;
      for (const canvas of document.querySelectorAll('[data-graph-canvas]')) {
        if (canvas.closest('[hidden]')) continue;
        if (canvas.classList.contains('elimination-canvas') && !layoutEliminationCanvas(canvas)) continue;
        drawGraphConnections(canvas);
      }
    });
  }
  function layoutEliminationCanvas(canvas){
    const cards=$$('[data-graph-key]',canvas);
    if(!cards.length)return false;
    const cardHeights=cards.map(card=>card.getBoundingClientRect().height);
    if(cardHeights.some(height=>height<=0))return false;
    const layout=ManaBrackets.layoutEliminationBracket(Number(canvas.dataset.bracketCapacity),cardHeights);
    if(!layout.positions.length)return false;
    const cardsByKey=new Map(cards.map(card=>[card.dataset.graphKey,card]));
    for(const position of layout.positions){
      const card=cardsByKey.get(position.key);
      if(card)card.style.top=`${position.center}px`;
    }
    canvas.style.height=`${layout.height}px`;
    canvas.dataset.layoutReady='true';
    return true;
  }
  function drawGraphConnections(canvas){
    const svg=$('svg.graph-connectors',canvas);
    if(!svg)return;
    svg.replaceChildren();
    const width=canvas.scrollWidth,height=canvas.scrollHeight;
    svg.setAttribute('width',String(width));svg.setAttribute('height',String(height));svg.setAttribute('viewBox',`0 0 ${width} ${height}`);
    let edges=[];try{edges=JSON.parse(canvas.getAttribute('data-graph-edges')||'[]');}catch{return;}
    const canvasRect=canvas.getBoundingClientRect();
    const positions = new Map($$('[data-graph-key]', canvas).map(node =>
      [node.dataset.graphKey, node.getBoundingClientRect()]));
    const paths = document.createDocumentFragment();
    for (const edge of edges) {
      const a = positions.get(edge.from);
      const b = positions.get(edge.to);
      if (!a || !b) continue;
      const x1=a.right-canvasRect.left,y1=a.top+a.height/2-canvasRect.top;
      const x2=b.left-canvasRect.left,y2=b.top+b.height/2-canvasRect.top;
      const curve=Math.max(24,(x2-x1)*.45);
      const path=document.createElementNS('http://www.w3.org/2000/svg','path');
      path.setAttribute('d',`M ${x1} ${y1} C ${x1+curve} ${y1}, ${x2-curve} ${y2}, ${x2} ${y2}`);
      path.setAttribute('class','graph-edge');paths.append(path);
    }
    svg.append(paths);
  }

  return {renderEliminationGraph, renderProgressionGraph, scheduleGraphConnections};
};
