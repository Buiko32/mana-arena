'use strict';

window.createLiveScoreboard = function createLiveScoreboard({element, getPlayer}) {
  const labels = {duel:'Duello 1v1', team:'Squadre', ffa:'Tutti contro tutti'};
  function renderSide(side, detail) {
    const row = element('div', undefined, 'history-side live-side');
    const members = element('div', undefined, 'live-members');
    for (const member of side.members) {
      const person = element('div', undefined, 'history-player live-player');
      person.innerHTML = window.renderPlayerAvatar(getPlayer(member.id) || {});
      person.append(element('strong', member.name));
      members.append(person);
    }
    const score = element('div', undefined, 'live-score');
    const change = element('span', undefined, 'live-change');
    change.setAttribute('aria-hidden', 'true');
    score.append(element('strong', undefined, 'live-total'), change);
    const unit = element('span', 'PV', 'live-score-unit');
    unit.setAttribute('aria-hidden', 'true');
    score.append(unit);
    row.append(members, score);
    if (detail) row.append(element('span', `Vita iniziale · ${side.initial} PV`, 'muted'),
      element('span', undefined, 'live-odds muted'));
    return row;
  }

  function appendTournamentHeading(heading, name, round) {
    const trophy = element('span', '🏆');
    trophy.setAttribute('aria-hidden', 'true');
    const title = element('span');
    title.append(trophy, document.createTextNode(' ' + name));
    heading.append(title);
    if (Number.isInteger(round)) heading.append(element('span', `Turno ${round}`, 'live-round'));
    heading.classList.add('live-tournament-heading');
  }

  function gameHeading(game, tag) {
    const heading = element(tag, undefined, 'live-card-heading');
    heading.tabIndex = -1;
    if (game.kind === 'tournament') {
      appendTournamentHeading(heading, game.tournament_name || 'Torneo', game.round);
    } else {
      heading.append(element('span', game.format === 'duel' ? 'Duello in corso' : 'In corso', 'live-in-progress'),
        element('span', `Amichevole · ${labels[game.format]}`));
    }
    return heading;
  }

  function renderSummary(game) {
    const card = element('article', undefined, 'history-match live-summary');
    const open = element('a', 'Apri partita →', 'live-open');
    open.href = '#live/' + encodeURIComponent(game.id);
    const heading = gameHeading(game, 'h3');
    card.append(heading, renderSides(game, false), element('div', undefined, 'arena-preview-host'), open, element('div', undefined, 'live-market-host'));
    return card;
  }

  function renderDetail(game) {
    const card = element('article', undefined, 'history-match live-detail');
    const heading = gameHeading(game, 'h3');
    card.append(heading, renderSides(game, true));
    const estimate = element('p', 'Stima basata su vita residua, Elo, forma e scontri diretti', 'live-estimate muted');
    card.append(estimate, element('div', undefined, 'arena-preview-host'), element('div', undefined, 'live-market-host'));
    return card;
  }

  function renderSides(game, detail) {
    const sides = element('div', undefined, game.format === 'duel' ? 'live-sides live-duel' : 'live-sides');
    sides.append(...game.sides.map(side => renderSide(side, detail)));
    if (game.format === 'duel') {
      const mark = element('img', undefined, 'live-duel-mark');
      mark.src = '/static/mana-fragment.svg';
      mark.alt = '';
      sides.append(mark);
    }
    return sides;
  }

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const scoreTimers = new WeakMap();

  function showLife(total, life, count) {
    clearTimeout(scoreTimers.get(total));
    const displayed = Number(total.textContent);
    const distance = Math.abs(life - displayed);
    // Keep large corrections from leaving the spectator score behind the match.
    if (!count || reducedMotion.matches || distance > 30 || distance === 0) {
      total.textContent = life;
      return 0;
    }

    const direction = Math.sign(life - displayed);
    const delay = Math.min(85, Math.floor(850 / distance));
    let value = displayed;
    function tick() {
      if (!total.isConnected) return;
      value += direction;
      total.textContent = value;
      if (value !== life) scoreTimers.set(total, setTimeout(tick, delay));
    }
    scoreTimers.set(total, setTimeout(tick, delay));
    return distance * delay;
  }

  function updateScores(card, game) {
    card.querySelectorAll('.live-side').forEach((row, index) => {
      const {life} = game.sides[index];
      const total = row.querySelector('.live-total');
      const delta = life - Number(total.dataset.life);
      if (delta !== 0) {
        const isUpdate = Number.isFinite(delta);
        const countTime = showLife(total, life, isUpdate && game.format === 'duel');
        total.dataset.life = life;
        total.setAttribute('aria-label', life + ' punti vita');
        if (isUpdate) {
          const change = row.querySelector('.live-change');
          change.textContent = delta > 0 ? '+' + delta : '−' + Math.abs(delta);
          row.removeAttribute('data-change');
          row.style.setProperty('--live-count-duration', Math.max(550, countTime + 85) + 'ms');
          void change.offsetWidth;
          row.dataset.change = delta > 0 ? 'gain' : 'loss';
        }
      }
      const odds = row.querySelector('.live-odds');
      if (odds) {
        odds.hidden = !game.prediction;
        odds.textContent = game.prediction ? `${game.prediction[index]}% di vittoria stimata` : '';
      }
    });
    const estimate = card.querySelector('.live-estimate');
    if (estimate) estimate.hidden = !game.prediction;
  }


  return {renderDetail, renderSummary, updateScores, appendTournamentHeading};
};
