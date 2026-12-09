(() => {
  'use strict';
  const host = document.querySelector('#elo-history-chart');
  if (!host) return;

  const palette = ['#76e4cf','#ffab73','#a8a0ff','#f4dd6d','#f495cb','#8bc2ff',
    '#a7e37c','#ff848a','#57d9fa','#dcb2ff','#ffbfdb','#c9d977'];
  const timeZone = 'Europe/Rome';
  const calendar = new Intl.DateTimeFormat('it-IT', {day:'2-digit', month:'short', year:'numeric', timeZone});
  const clock = new Intl.DateTimeFormat('it-IT', {day:'2-digit', month:'short', hour:'2-digit', minute:'2-digit', timeZone});
  const number = new Intl.NumberFormat('it-IT');
  const escape = value => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  let players = null, snapshot, pending, drawnWidth = 0;
  let pointed = null, focused = null, pinned = null;

  function updateHighlight() {
    const active = pointed ?? focused ?? pinned;
    const plot = host.querySelector('.elo-history-plot');
    if (!plot) return;
    plot.classList.toggle('has-highlight', active !== null);
    for (const element of plot.querySelectorAll('[data-elo-player]')) {
      element.classList.toggle('is-highlighted', Number(element.dataset.eloPlayer) === active);
      if (element.matches('button')) element.setAttribute('aria-pressed', Number(element.dataset.eloPlayer) === pinned);
    }
    const player = players[active];
    const label = player ? `${player.name} · ${number.format(player.points.at(-1)[1])} Elo` : 'Passa su una linea o seleziona un avatar.';
    const status = host.querySelector('.elo-history-selection');
    if (status.textContent !== label) status.textContent = label;
  }

  function draw() {
    const width = host.clientWidth;
    if (!players || width === 0 || width === drawnWidth) return;
    drawnWidth = width;
    if (!players.length) {
      host.innerHTML = '<p class="muted">Lo storico Elo apparirà quando ci saranno giocatori in classifica.</p>';
      return;
    }
    const spacing = 34, left = 43, top = 21;
    const right = width - 52, endpointX = width - 20;
    const height = Math.max(292, players.length * spacing + 55);
    const bottom = height - 33;
    let start = Infinity, end = -Infinity, low = Infinity, high = -Infinity;
    for (const player of players) {
      for (const [at, rating] of player.points) {
        start = Math.min(start, at);
        end = Math.max(end, at);
        low = Math.min(low, rating);
        high = Math.max(high, rating);
      }
    }
    const roughStep = Math.max(10, (high - low) / 4);
    const base = 10 ** Math.floor(Math.log10(roughStep));
    const step = [1, 2, 5, 10].find(value => value * base >= roughStep) * base;
    const minimum = Math.floor((low - 1) / step) * step;
    const maximum = Math.ceil((high + 1) / step) * step;
    const x = time => end === start ? left : left + (time - start) / (end - start) * (right - left);
    const y = rating => top + (maximum - rating) / (maximum - minimum) * (bottom - top);
    const grid = [];
    for (let rating = minimum; rating <= maximum; rating += step) {
      const level = y(rating);
      grid.push(`<path d="M${left} ${level}H${right}"/><text x="${left - 7}" y="${level}" text-anchor="end" dominant-baseline="middle">${rating}</text>`);
    }
    const dateFormat = end - start >= 86_400_000 || end === start ? calendar : clock;
    const tickCount = end === start ? 1 : width < 600 ? 2 : 4;
    for (let i = 0; i < tickCount; i++) {
      const progress = tickCount === 1 ? .5 : i / (tickCount - 1);
      const anchor = progress === 0 ? 'start' : progress === 1 ? 'end' : 'middle';
      grid.push(`<text x="${left + (right-left)*progress}" y="${height-9}" text-anchor="${anchor}">${dateFormat.format(start + (end-start)*progress)}</text>`);
    }

    const series = players.map((player, index) => {
      const [firstTime, firstRating] = player.points[0];
      const finalY = y(player.points.at(-1)[1]);
      const steps = player.points.slice(1).map(([time,rating]) => `H${x(time)}V${y(rating)}`).join('');
      const color = palette[index] ?? `hsl(${(index * 137.508) % 360} 80% 73%)`;
      return {player, index, finalY, endpointY:finalY, color, path:`M${x(firstTime)} ${y(firstRating)}${steps}H${right}`};
    });
    const byHeight = [...series].sort((a,b) => a.finalY - b.finalY);
    let available = top;
    for (const line of byHeight) {
      line.endpointY = Math.max(available, line.endpointY);
      available = line.endpointY + spacing;
    }
    available = bottom;
    for (const line of byHeight.reverse()) {
      line.endpointY = Math.min(available, line.endpointY);
      available = line.endpointY - spacing;
    }
    const lines = series.map(line => `<g class="elo-history-series" data-elo-player="${line.index}" style="--elo-series:${line.color}">
      <path class="elo-history-line" d="${line.path}"/>
      <path class="elo-history-leader" d="M${right} ${line.finalY} L${endpointX} ${line.endpointY}"/>
      <circle class="elo-history-point" cx="${right}" cy="${line.finalY}" r="2.5"/>
      <path class="elo-history-hit" d="${line.path}"/>
    </g>`).join('');
    const avatars = series.map(({player,index,color,endpointY}) => {
      const label = escape(`${player.name} · ${number.format(player.points.at(-1)[1])} Elo`);
      return `<button type="button" class="elo-history-endpoint" data-elo-player="${index}" style="--elo-series:${color};--elo-end-y:${endpointY}px" aria-label="${label}" title="${label}" aria-pressed="false">${window.renderPlayerAvatar(player)}</button>`;
    }).join('');
    const restoreFocus = host.contains(document.activeElement) ? document.activeElement.dataset.eloPlayer : undefined;
    pointed = focused = null;
    host.innerHTML = `<p class="elo-history-selection" aria-live="polite"></p>
      <div class="elo-history-plot" style="--elo-height:${height}px">
        <svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Andamento dei punteggi Elo nel tempo">
          <g class="elo-history-grid">${grid.join('')}</g>${lines}
        </svg>${avatars}
      </div>`;
    if (restoreFocus !== undefined) host.querySelector(`button[data-elo-player="${restoreFocus}"]`)?.focus({preventScroll:true});
    updateHighlight();
  }

  function watch(event, attribute) {
    const current = event.target.closest('[data-elo-player]');
    const other = event.relatedTarget?.closest?.('[data-elo-player]');
    if (!current || current === other) return;
    const leaving = event.type === 'pointerout' || event.type === 'focusout';
    const value = leaving ? null : Number(current.dataset.eloPlayer);
    if (attribute === 'pointer') pointed = value;
    else focused = value;
    updateHighlight();
  }
  for (const event of ['pointerover','pointerout']) host.addEventListener(event, e => watch(e, 'pointer'));
  for (const event of ['focusin','focusout']) host.addEventListener(event, e => watch(e, 'focus'));
  host.addEventListener('click', event => {
    const target = event.target.closest('[data-elo-player]');
    if (!target) return;
    const index = Number(target.dataset.eloPlayer);
    pinned = pinned === index ? null : index;
    updateHighlight();
  });
  host.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    pinned = pointed = focused = null;
    updateHighlight();
  });
  new ResizeObserver(draw).observe(host);

  async function load() {
    try {
      const response = await fetch('/api/public/ranking/history', {cache:'no-store'});
      if (!response.ok) throw Error();
      const data = await response.json();
      const content = JSON.stringify(data);
      if (content === snapshot) return;
      const previous = players?.[pinned]?.id;
      players = data.sort((a,b) => a.id.localeCompare(b.id));
      const index = players.findIndex(player => player.id === previous);
      pinned = index < 0 ? null : index;
      snapshot = content;
      drawnWidth = 0;
      draw();
    } catch {
      if (players === null) {
        host.innerHTML = '<p>Storico Elo non disponibile.</p><button class="button quiet" type="button">Riprova</button>';
        host.querySelector('button').addEventListener('click', refresh);
      }
    }
  }
  function refresh() {
    if (!pending) pending = load().finally(() => {pending = null;});
    return pending;
  }
  window.ManaEloHistory = {refresh};
})();
