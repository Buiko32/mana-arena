"""Personal weekly missions replayed from finalized results."""
import json
from dataclasses import dataclass, field, replace
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache
from hashlib import sha256
from itertools import combinations
from zoneinfo import ZoneInfo

ROME = ZoneInfo('Europe/Rome')
WEEKLY_LIMIT = 60
# Earlier results remain outside the mission economy.
START_DATE = date(2026, 11, 26)
EXPANDED_POOL_START = date(2026, 12, 7)
HIGH_LIFE_POOL_START = date(2026, 12, 14)
PLATINUM_REWARD = 10


@dataclass(frozen=True)
class Mission:
    key: str
    title: str
    description: str
    reward: int
    target: int = 1
    minimum_life: int | None = None


ORIGINAL_CATALOG = (
    Mission('first', 'Assalto al trono', 'Gioca contro il giocatore più in alto in classifica tra gli altri partecipanti.', 15),
    Mission('last', 'Duello in coda', 'Gioca contro il giocatore più in basso in classifica tra gli altri partecipanti.', 5),
    Mission('tournament', 'Ingresso nell’arena', 'Completa almeno una partita di torneo.', 5),
    Mission('play_5', 'Cinque scintille', 'Completa 5 partite.', 10, 5),
    Mission('play_10', 'Maratoneta', 'Completa 10 partite.', 25, 10),
    Mission('win_3', "Non c'è due senza tre", 'Vinci contro 3 avversari diversi.', 15, 3),
    Mission('win_5', 'Cinquina arcana', 'Vinci contro 5 avversari diversi.', 20, 5),
    Mission('days', 'Tre giorni di magia', 'Completa almeno una partita in 3 giorni diversi.', 5, 3),
    Mission('opponents', 'Non ho paura di nessuno', 'Gioca contro 4 avversari diversi.', 10, 4),
    Mission('team', 'Squadra che vince non si cambia', 'Vinci una partita a squadre.', 10),
    Mission('podium', 'Caos su carte', 'Arriva tra i primi 3 in un tutti contro tutti con almeno 4 giocatori.', 10),
)


CATALOG = ORIGINAL_CATALOG + (
    Mission('win_5_matches', 'Bingo!', 'Vinci 5 partite.', 15, 5),
    Mission('opponents_3', 'Giro di boa', 'Gioca contro 3 avversari diversi.', 10, 3),
)
HIGH_LIFE_MISSION = Mission(
    'win_high_life', 'È tutto qui quello che sai fare?',
    'Vinci una partita registrata dal Segnavita con almeno {life} punti vita rimanenti.', 15,
)
HIGH_LIFE_CATALOG = CATALOG + (HIGH_LIFE_MISSION,)


@lru_cache(maxsize=3)
def mission_sets(catalog):
    max_size = min(len(catalog), WEEKLY_LIMIT // min(m.reward for m in catalog))
    return tuple(group for size in range(1, max_size + 1)
                 for group in combinations(catalog, size)
                 if sum(mission.reward for mission in group) == WEEKLY_LIMIT)


def local_date(value):
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(ROME).date()


def monday(day):
    return day - timedelta(days=day.weekday())


def week_start(value):
    return monday(local_date(value))


def assigned_missions(player_id, week):
    # Alternating pools ensure even a repeated random draw changes on Monday.
    parity = (week.toordinal() // 7) % 2
    catalog = HIGH_LIFE_CATALOG if week >= HIGH_LIFE_POOL_START else (
        CATALOG if week >= EXPANDED_POOL_START else ORIGINAL_CATALOG
    )
    groups = mission_sets(catalog)[parity::2]
    digest = sha256(f'weekly-missions:{player_id}:{week.isoformat()}'.encode()).digest()
    index = int.from_bytes(digest, 'big') % len(groups)
    if week in (EXPANDED_POOL_START, HIGH_LIFE_POOL_START) and groups[index] == assigned_missions(player_id, week - timedelta(days=7)):
        index = (index + 1) % len(groups)
    group = groups[index]
    if HIGH_LIFE_MISSION not in group:
        return group
    # A separate draw keeps the threshold stable across requests and result replays.
    life_draw = sha256(f'weekly-missions:minimum-life:{player_id}:{week.isoformat()}'.encode()).digest()
    life = 17 + int.from_bytes(life_draw, 'big') % 3
    return tuple(replace(m, minimum_life=life, description=m.description.format(life=life))
                 if m == HIGH_LIFE_MISSION else m for m in group)


@dataclass
class Progress:
    matches: int = 0
    wins: int = 0
    max_winning_life: int = 0
    days: set = field(default_factory=set)
    opponents: set = field(default_factory=set)
    defeated: dict[str, None] = field(default_factory=dict)
    milestones: set = field(default_factory=set)

    def value(self, key):
        if key in ('play_5', 'play_10'):
            return self.matches
        if key in ('win_3', 'win_5'):
            return len(self.defeated)
        if key == 'win_5_matches':
            return self.wins
        if key in ('opponents', 'opponents_3'):
            return len(self.opponents)
        if key == 'days':
            return len(self.days)
        return int(key in self.milestones)


class WeeklyMissions:
    def __init__(self, conn=None):
        self.effects = {}
        if conn is not None:
            rows = conn.execute("SELECT player,week,item,data FROM shop_events WHERE action='use' ORDER BY id")
            for pid, start, item, data in rows:
                week = date.fromisoformat(start)
                self.effects.setdefault((pid,week), []).append((item,json.loads(data)))
                if item == 'carry':
                    self.effects.setdefault((pid,week+timedelta(days=7)), [])
        self.original = {}
        self.progress = {}
        self.balances = {}

    def record(self, timestamp, player_id, opponents, *, won=False, first=None, last=None,
               tournament=False, team=False, podium=False, winner_life=None):
        day = local_date(datetime.fromisoformat(timestamp))
        if day < START_DATE:
            return
        week = monday(day)
        progress = self.progress.setdefault((player_id, week), Progress())
        missions = assigned_missions(player_id, week)
        incomplete = [mission for mission in missions if progress.value(mission.key) < mission.target]
        progress.matches += 1
        progress.days.add(day)
        progress.opponents.update(opponents)
        progress.wins += int(won)
        if won:
            progress.defeated.update(dict.fromkeys(sorted(opponents)))
        milestones = {'first': first != player_id and first in opponents,
                      'last': last != player_id and last in opponents, 'tournament': tournament,
                      'team': team and won, 'podium': podium}
        progress.milestones.update(key for key, achieved in milestones.items() if achieved)
        if won and winner_life is not None:
            progress.max_winning_life = max(progress.max_winning_life,winner_life)
        if won and winner_life is not None and any(
            mission.minimum_life is not None and winner_life >= mission.minimum_life
            for mission in missions
        ):
            progress.milestones.add('win_high_life')
        reward = sum(m.reward for m in incomplete if progress.value(m.key) >= m.target)
        if week >= EXPANDED_POOL_START and incomplete and all(
            progress.value(m.key) >= m.target for m in incomplete
        ):
            reward += PLATINUM_REWARD
        self.balances[player_id] = self.balances.get(player_id,0) + reward
        self.original[player_id,week] = self.original.get((player_id,week),0)+reward

    def balance(self, player_id):
        total = self.balances.get(player_id, 0)
        # Reprice only modified weeks, including historical result corrections.
        for pid, week in self.effects:
            if pid == player_id:
                total -= self.original.get((pid,week),0)
                total += sum(m['reward'] for m in self.render(pid,week) if m['completed'])
        return total

    def current_progress(self,player_id):
        return self.progress.get((player_id,week_start(datetime.now(timezone.utc))),Progress())

    def current(self, player_id, *, now=None):
        week = week_start(now or datetime.now(timezone.utc))
        return self.render(player_id,week)

    def render(self,player_id,week,include_extras=True):
        progress = self.progress.get((player_id, week), Progress())
        assigned = list(assigned_missions(player_id,week))
        steps = {}
        effects = self.effects.get((player_id,week),[])
        for item, data in effects:
            key = data.get('target')
            if item == 'swap':
                replacement = next(m for m in CATALOG if m.key == data['replacement'])
                assigned = [replacement if m.key == key else m for m in assigned]
                steps.pop(key,None)
            if item == 'step':
                steps[key] = steps.get(key,0)+1
        def value(key):
            return progress.value(key)+steps.get(key,0)
        missions = [
            {'key': m.key, 'title': m.title, 'description': m.description, 'reward': m.reward,
             'target': m.target, 'progress': min(value(m.key), m.target),
             'completed': value(m.key) >= m.target,
             'tier': 'gold' if m.reward >= 20 else 'silver' if m.reward >= 10 else 'bronze'}
            for m in assigned
        ]
        for mission in missions:
            if mission['key'] == 'win_5':
                mission['defeated_ids'] = list(progress.defeated)[:mission['target']]
            if mission['key'] in ('opponents', 'opponents_3'):
                mission['played_opponent_ids'] = sorted(progress.opponents)
        if week >= EXPANDED_POOL_START:
            completed = sum(m['completed'] for m in missions)
            missions.append({
                'key': 'platinum', 'title': 'Specialista della settimana',
                'description': 'Completa tutte le missioni settimanali assegnate.',
                'reward': PLATINUM_REWARD, 'target': len(missions), 'progress': completed,
                'completed': completed == len(missions), 'tier': 'platinum',
            })
        if not include_extras:
            return missions
        for item,data in effects:
            if item in ('extra','pact'):
                extra = item == 'extra'
                count = (progress.matches if extra else progress.wins)-data['start']
                target = 5 if extra else 7
                missions.append(dict(key=item,extra=True,tier='gold',target=target,
                    title='Missione extra' if extra else "Patto dell’avventuriero",
                    description='Gioca 5 partite dopo l’attivazione.' if extra else 'Vinci 7 partite dopo l’attivazione.',
                    reward=25 if extra else 50,progress=min(target,max(0,count)),completed=count>=target))
        last = week-timedelta(days=7)
        for item,data in self.effects.get((player_id,last),[]):
            if item != 'carry':
                continue
            old = next((m for m in self.render(player_id,last,False) if m['key']==data['target']),None)
            if old and not old['completed']:
                key = old['key']
                previous = self.progress.get((player_id,last),Progress())
                count = old['progress']+progress.value(key)
                if key=='win_high_life':
                    requirement = next(m.minimum_life for m in assigned_missions(player_id,last) if m.key==key)
                    count = int(progress.max_winning_life >= requirement)
                if key in ('opponents','opponents_3'):
                    count -= len(previous.opponents & progress.opponents)
                if key in ('win_3','win_5'):
                    count -= len(previous.defeated.keys() & progress.defeated.keys())
                missions.append(dict(old,key='carry_'+key,title='Memoria · '+old['title'],extra=True,
                                     progress=min(count,old['target']),completed=count>=old['target']))
        return missions
