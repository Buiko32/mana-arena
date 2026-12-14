(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;',
  }[char]));
  async function api(path) {
    const response = await fetch(path);
    const data = await response.json();
    if (!response.ok) throw Error(data.detail?.message || 'Operazione non riuscita.');
    return data;
  }
  const profileContent = $('#profile-content');
  const profileDate = new Intl.DateTimeFormat('it-IT', {dateStyle:'medium',timeZone:'Europe/Rome'});
  const utcTime = date => {
    const iso = date.replace(' ', 'T');
    return Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(iso) ? iso : iso.length === 10 ? iso : iso + 'Z');
  };
  const historyDate = new Intl.DateTimeFormat('it-IT', {dateStyle:'medium',timeStyle:'short',timeZone:'Europe/Rome'});
  const dayKey = new Intl.DateTimeFormat('sv-SE', {year:'numeric',month:'2-digit',day:'2-digit',timeZone:'Europe/Rome'});
  const labelDate = date => profileDate.format(utcTime(date));

  function dailyClosingValues(history) {
    const days = new Map();
    for (const point of history) {
      const day = dayKey.format(utcTime(point.date));
      days.set(day, {...point, date:day});
    }
    return [...days.values()];
  }
  const statsUrl = id => `/api/public/players/${encodeURIComponent(id)}/statistics`;

  function profileChart(history, key, title) {
    let low = Infinity, high = -Infinity;
    for (const point of history) {
      low = Math.min(low, point[key]);
      high = Math.max(high, point[key]);
    }
    const start = utcTime(history[0].date), end = utcTime(history.at(-1).date);
    const x = point => start === end ? 150 : 5 + 290 * (utcTime(point.date) - start) / (end - start);
    const y = point => {
      if (high === low) return 50;
      const ratio = (point[key] - low) / (high - low);
      return 7 + 86 * (key === 'rank' ? ratio : 1 - ratio);
    };
    const [top,bottom] = key === 'rank' ? [low,high] : [high,low];
    const line = history.slice(1).map(point => `L${x(point)} ${y(point)}`).join(' ');
    return `<figure class="profile-chart"><figcaption>${title}</figcaption>
      <div class="profile-chart-body"><div class="profile-chart-scale"><span>${top}</span>${top === bottom ? '' : `<span>${bottom}</span>`}</div>
      <svg viewBox="0 0 300 100" preserveAspectRatio="none" role="group" aria-label="${title}">
        <path class="profile-chart-grid" d="M0 7H300 M0 50H300 M0 93H300"/>
        <path class="profile-chart-line" d="M${x(history[0])} ${y(history[0])} ${line}"/>
        ${history.map(point => {
          const value = key === 'rank' ? 'Posizione #' + point.rank : point.rating + ' Elo';
          const label = `${value} · ${labelDate(point.date)}`;
          return `<circle cx="${x(point)}" cy="${y(point)}" r="2.5" tabindex="0" role="img" aria-label="${esc(label)}"><title>${esc(label)}</title></circle>`;
        }).join('')}
      </svg></div>
      <div class="profile-chart-dates"><span>${labelDate(history[0].date)}</span>${start === end ? '' : `<span>${labelDate(history.at(-1).date)}</span>`}</div></figure>`;
  }

  function opponentList(opponents) {
    return opponents.map(player => `<span class="profile-opponent">${window.renderPlayerAvatar(player)}<strong>${esc(player.name)}</strong></span>`).join('');
  }

  function recentResult(match) {
    const won = match.result === 'win';
    const placement = Number.isInteger(match.position) ? `${match.position}° su ${match.field_size}` : null;
    const label = placement || (won ? 'Vittoria' : 'Sconfitta');
    const delta = match.elo_delta;
    const points = Number.isInteger(delta)
      ? `<strong class="profile-result-elo match-card-elo" data-direction="${Math.sign(delta)}">${delta > 0 ? '+' : delta < 0 ? '−' : ''}${Math.abs(delta)} Elo</strong>`
      : '';
    const date = match.date ? historyDate.format(utcTime(match.date)) : '';
    return `<li title="${esc(date)}"><span class="profile-match-outcome ${esc(match.result)}" role="img" aria-label="${label}">${placement || (won ? 'V' : 'S')}</span><span class="profile-match-opponents">${opponentList(match.opponents)}</span>${points}</li>`;
  }

  function headToHead(records = []) {
    const title = '<h3 id="profile-head-to-head">Testa a testa · Duelli Elo</h3>';
    if (!records.length) return title + '<p class="muted">Nessun duello valido per l’Elo.</p>';
    const percent = new Intl.NumberFormat('it-IT', {style:'percent', maximumFractionDigits:1});
    const rows = records.map(({opponent, wins, losses}) => `<tr>
      <th scope="row">${opponentList([opponent])}</th><td>${wins}–${losses}</td>
      <td>${percent.format(wins / (wins + losses))}</td></tr>`).join('');
    return `${title}<div class="table-wrap profile-head-to-head"><table aria-labelledby="profile-head-to-head">
      <thead><tr><th scope="col">Avversario</th><th scope="col">V–S</th><th scope="col">% vittorie</th></tr></thead>
      <tbody>${rows}</tbody></table></div>`;
  }

  function weeklyMissions(missions) {
    if (!missions?.length) return '';
    const assigned = missions.filter(mission => mission.tier !== 'platinum' && !mission.extra);
    const completed = assigned.filter(mission => mission.completed).length;
    return `<details class="weekly-missions" open>
      <summary>
        <svg class="profile-magic-mark" viewBox="0 0 32 40" aria-hidden="true"><path fill="currentColor" d="M1 22 3 6l5 13 3-16 5 14L21 0l3 15 6-10 1 16c-8 2-12 8-15 19C13 30 9 25 1 22Z"/></svg><span class="weekly-missions-title">Missioni settimanali</span>
        <span class="weekly-missions-count" aria-label="${completed} missioni completate su ${assigned.length}">${completed} di ${assigned.length} completate</span>
        <span class="weekly-missions-chevron" aria-hidden="true"></span>
      </summary>
      <ul>${missions.map(mission => {
        const reward = `<span class="mana-balance" aria-label="${mission.reward} frammenti di mana"><span class="mana-fragment-icon" aria-hidden="true"></span>+${mission.reward}</span>`;
        const arcane = mission.key === 'win_5';
        const remaining = mission.target - mission.progress;
        const opponents = mission.available_opponents;
        const defeated = (mission.defeated_opponents || []).map(player => `
          <span class="weekly-defeated-player" title="${esc(player.name)}" role="img" aria-label="${esc(player.name)}, sconfitto">
            ${window.renderPlayerAvatar(player)}<span class="weekly-defeated-cross" aria-hidden="true">×</span>
          </span>`).join('');
        return `<li class="weekly-mission${mission.completed ? ' is-complete' : ''}">
        <span class="weekly-trophy ${esc(mission.tier)}" aria-hidden="true">🏆</span>
        <div class="weekly-mission-content">
          <strong>${esc(mission.title)}</strong>
          <small>${esc(mission.description)}</small>
          <div class="weekly-mission-progress">
            <progress aria-label="${esc(mission.title)}" value="${mission.progress}" max="${mission.target}"></progress>
            <span>${mission.progress}/${mission.target}</span>
            ${arcane ? '' : reward}
            ${mission.completed ? '<span class="weekly-check" role="img" aria-label="Completata">✓</span>' : ''}
          </div>
          ${remaining > 0 && opponents ? `<small class="weekly-mission-opponents">
            <strong>${remaining === 1 ? 'Manca 1 avversario' : `Mancano ${remaining} avversari`}</strong>
            <span>${opponents.length ? `Da sfidare: ${opponents.map(esc).join(', ')}` : 'Nessun altro giocatore attivo da sfidare.'}</span>
          </small>` : ''}
        </div>
        ${arcane ? `<div class="weekly-mission-reward">
          ${defeated ? `<div class="weekly-defeated-players">${defeated}</div>` : ''}
          ${reward}
        </div>` : ''}
      </li>`;
      }).join('')}</ul>
      <a class="button quiet" href="/#emporio" hidden data-inventory>Apri inventario missioni</a>
    </details>`;
  }

  function renderStatistics(stats) {
    const {player,history,best_win:bestWin,recent_results:results} = stats;
    const winRate = player.matches ? `${new Intl.NumberFormat('it-IT',{style:'percent',maximumFractionDigits:1}).format(player.wins/player.matches)}` : '—';
    const metrics = [
      ['Totale', `${player.wins} V · ${player.losses} S`], ['Vittorie', winRate],
      ['Picco Elo', stats.peak_rating], ['Miglior posizione', `#${stats.best_rank}`],
      ['Serie di vittorie attuale', stats.win_streak], ['Serie di vittorie più lunga', stats.longest_win_streak],
    ];
    const placement = stats.placement;
    const placementPlayed = Math.min(placement.played, placement.total);
    const placementContent = `<section class="profile-placement">
      <h3>Piazzamento Elo · ${placementPlayed}/${placement.total} partite</h3>
      <progress aria-label="Piazzamento Elo" value="${placementPlayed}" max="${placement.total}"></progress>
    </section>`;
    const streakBadge = [10, 5].find(milestone => stats.longest_win_streak >= milestone);
    const daily = dailyClosingValues(history);
    const historyContent = daily.length ? `
      <div class="profile-charts">${profileChart(daily,'rating','Elo nel tempo')}${profileChart(daily,'rank','Posizione nel tempo')}</div>
      <details class="profile-history"><summary>Variazioni durante la giornata</summary>
        <div class="table-wrap"><table><thead><tr><th>Data e ora</th><th>Elo</th><th>Posizione</th></tr></thead><tbody>
        ${history.slice().reverse().map(point=>`<tr><td>${historyDate.format(utcTime(point.date))}</td><td>${point.rating}</td><td>#${point.rank}</td></tr>`).join('')}</tbody></table></div>
      </details>` : '<p class="muted">Lo storico appare dopo la prima partita valida per l’Elo.</p>';
    document.title = `${player.name} · Mana Arena`;
    const heading = document.createElement('h1');
    heading.textContent = player.name;
    const portrait = summonerPortrait(player, stats.summoner);
    const identity = document.createElement('div');
    identity.className = 'codex-identity';
    identity.innerHTML = window.renderPlayerAvatar(player);
    identity.append(heading);
    $('#profile-heading').replaceChildren(portrait, identity);
    const summary = $('#profile-summary');
    const open = new Set([...summary.querySelectorAll('details[open]')].map(item => item.id));
    const disclosure = (id, title, body) => `<details id="${id}" class="profile-disclosure"${open.has(id) ? ' open' : ''}><summary>${title}</summary><div>${body}</div></details>`;
    const missionsOpen = summary.querySelector('.weekly-missions')?.open ?? true;
    const number = new Intl.NumberFormat('it-IT', {useGrouping:'always'});
    $('#profile-key-metrics').innerHTML = `<div><dt>Elo</dt><dd>${number.format(player.rating)}</dd></div>
      <div><dt>Frammenti Mana</dt><dd class="mana-balance"><span class="mana-fragment-icon" aria-hidden="true"></span>${number.format(player.mana_fragments ?? 0)}</dd>
        ${player.can_spend_mana_fragments === false ? '<dd class="mana-spend-note muted">Uso sospeso nelle prime 3 posizioni</dd>' : ''}</div>
      <div><dt>Classifica</dt><dd>#${player.rank}</dd></div>`;
    summary.innerHTML = `
      ${weeklyMissions(stats.weekly_missions)}
      ${results?.length ? `<section class="profile-recent"><h2>Ultime 5 partite Elo</h2><ol class="profile-recent-matches">${results.slice().reverse().map(recentResult).join('')}</ol></section>` : ''}
      ${disclosure('profile-performance', 'Andamento Elo e storico', `<dl class="profile-metrics">${metrics.map(([label,value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
        ${placementContent}${streakBadge ? `<p class="profile-streak-badge">Traguardo · ${streakBadge} vittorie di fila</p>` : ''}${historyContent}`)}
      ${bestWin ? disclosure('profile-record', 'Miglior vittoria', `<div class="profile-best-win"><div class="profile-best-opponents">${bestWin.opponent_profiles ? opponentList(bestWin.opponent_profiles) : esc(bestWin.opponents.join(' e '))}</div><strong class="profile-best-gain">+${bestWin.gain} Elo</strong></div>`) : ''}
      ${disclosure('profile-rivals', 'Testa a testa', headToHead(stats.head_to_head))}`;
    const missions = summary.querySelector('.weekly-missions');
    if (missions) missions.open = missionsOpen;
  }

  function renderAchievements(data) {
    const panel = $('#profile-achievements');
    const count = data.items.filter(item => item.unlocked_at).length;
    const active = Boolean(data.starts_at);
    panel.innerHTML = `<div class="achievement-heading"><h2>Traguardi</h2>
      <p class="muted">${active ? `${count}/${data.items.length} sbloccati · In corso dal ${esc(labelDate(data.starts_at))}` : 'Gli sblocchi saranno disponibili prossimamente. Il progresso partirà all’attivazione.'}</p></div>
      <ul class="achievement-list">${data.items.map(item => `<li class="achievement-card" data-earned="${Boolean(item.unlocked_at)}">
        <div class="achievement-art" aria-hidden="true"></div><div><h3>${esc(item.title)}</h3>
        <p>${esc(item.requirement)}</p><p class="achievement-reward">${esc(item.reward.label)}</p>
        ${active && item.progress.length ? `<ul class="achievement-progress">${item.progress.map(step => `<li><span aria-hidden="true">${step.done ? '✓' : '○'}</span><span class="visually-hidden">${step.done ? 'Completato' : 'Da fare'}. </span> ${esc(step.name)}</li>`).join('')}</ul>` : ''}
        <p class="achievement-status">${item.unlocked_at ? `Sbloccato il ${esc(labelDate(item.unlocked_at))} · ${esc(item.event)}` : active ? 'Da sbloccare' : 'Bloccato'}</p></div>
      </li>`).join('')}</ul>`;
    const arena = window.ManaLiveArena;
    panel.querySelectorAll('.achievement-art').forEach((art, index) => {
      const {group,value} = data.items[index].reward;
      if (group === 'frame') {
        art.classList.add('summoner-frame-swatch','arena-hero-frame');
        art.dataset.frame = value;
      } else {
        art.append(arena.avatarArt({[group]: value}));
      }
    });
  }

  function setupProfileTabs() {
    const tabs = [$('#profile-tab-overview'), $('#profile-tab-achievements')];
    function select(index, updateUrl) {
      tabs.forEach((tab, position) => {
        const selected = index === position;
        tab.tabIndex = selected ? 0 : -1;
        tab.setAttribute('aria-selected', String(selected));
        document.getElementById(tab.getAttribute('aria-controls')).hidden = !selected;
      });
      if (updateUrl) window.history.replaceState(null, '', location.pathname + location.search + (index ? '#traguardi' : ''));
    }
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => select(index, true));
      tab.addEventListener('keydown', event => {
        const next = {ArrowLeft:1-index, ArrowRight:1-index, Home:0, End:1}[event.key];
        if (next === undefined) return;
        event.preventDefault();
        select(next, true);
        tabs[next].focus();
      });
    });
    select(location.hash === '#traguardi' ? 1 : 0, false);
  }

  function summonerPortrait(player, summoner) {
    return window.ManaLiveArena.portrait(player.id, player.name, {[player.id]: summoner}, 0);
  }

  async function openProfile() {
    try {
      const rawId = location.pathname.split('/')[2];
      const explicitId = rawId ? decodeURIComponent(rawId) : '';
      const [viewer, requestedStats] = await Promise.all([
        api('/api/player/session').catch(() => null),
        explicitId ? api(statsUrl(explicitId)) : null,
      ]);
      const playerId = explicitId || viewer?.player_id;
      if (!playerId) {
        profileContent.textContent = 'Torna alla home e scegli il tuo nome per aprire il tuo profilo.';
        return;
      }
      const stats = requestedStats || await api(statsUrl(playerId));
      profileContent.innerHTML = `<div class="profile-overview"><div id="profile-heading" class="profile-header"></div><dl id="profile-key-metrics" class="profile-key-metrics"></dl></div>
        <div class="profile-tabs" role="tablist" aria-label="Sezioni del profilo">
          <button type="button" class="button quiet" id="profile-tab-overview" role="tab" aria-controls="profile-summary">Panoramica</button>
          <button type="button" class="button quiet" id="profile-tab-achievements" role="tab" aria-controls="profile-achievements">Traguardi</button>
        </div>
        <div id="profile-summary" role="tabpanel" aria-labelledby="profile-tab-overview" tabindex="0"></div>
        <div id="profile-achievements" role="tabpanel" aria-labelledby="profile-tab-achievements" tabindex="0" hidden></div>`;
      renderStatistics(stats);
      renderAchievements(stats.achievements);
      setupProfileTabs();
      if(viewer?.player_id===playerId && window.ShopPartner){
        ShopPartner.call('status').then(async info=>{
          if(!info.enabled||info.player!==playerId)return;
          const link=profileContent.querySelector('[data-inventory]');
          if(link)link.hidden=false;
          if(!info.enrolled){
            if(!await ShopPartner.enroll(info))return;
            info=await ShopPartner.call('status');
          }
          const host=document.createElement('div');
          profileContent.querySelector('.profile-overview').after(host);
          ShopPartner.reminder(host,info);
        }).catch(()=>{});
      }
      if (viewer?.player_id === playerId) {
        document.addEventListener('fantasy-summoner-changed', event => {
          $('#profile-heading .arena-hero').replaceWith(summonerPortrait(stats.player, event.detail));
        });
      }
    } catch (error) {
      profileContent.textContent = error.message;
    }
  }

  openProfile();
})();
