"""Permanent cosmetic awards earned from results recorded after launch."""
from collections import defaultdict
from datetime import datetime, timezone
import json


STARTER = {
    'hair': ('none', 'short', 'long'), 'eyes': ('natural', 'violet'),
    'robe': ('none', 'arcane'), 'scarf': ('none', 'violet'),
    'theme': ('viola', 'turchese', 'nero'), 'frame': ('none', 'frost'),
}
CATALOG = (
    ('revenge', 'Rivincita', 'Batti in duello un avversario che ti ha già sconfitto dal lancio.',
     'hair', 'wild', 'Capelli ribelli'),
    ('last_breath', 'Ultimo respiro', 'Vinci un duello dopo essere sceso a 3 punti vita o meno nel Segnavita.',
     'frame', 'ember', 'Brace imperiale'),
    ('underdog', 'Contro pronostico', 'Batti in duello un giocatore con almeno 150 Elo più di te a inizio partita.',
     'eyes', 'gold', 'Occhi dorati'),
    ('five_way', 'Tavolo conquistato', 'Vinci un tutti contro tutti da 5 giocatori.',
     'frame', 'grove', 'Custode dei rovi'),
    ('all_formats', 'Maestro dei formati', 'Vinci un duello, una partita a squadre e un tutti contro tutti.',
     'robe', 'crimson', 'Mantello cremisi'),
    ('champion', 'Campione dell’arena', 'Vinci un torneo.',
     'frame', 'void', 'Ossidiana arcana'),
)
FORMATS = {'duel': 'Duello', 'team': 'Squadre', 'ffa': 'Tutti contro tutti'}


def utc(value):
    date = datetime.fromisoformat(value)
    return date.astimezone(timezone.utc) if date.tzinfo else date.replace(tzinfo=timezone.utc)


def award(conn, player_id, achievement, at, event):
    conn.execute('''
        INSERT OR IGNORE INTO summoner_achievements
        SELECT ?,?,?,? FROM summoner_achievement_launch WHERE id=1 AND starts_at<=?
    ''', (player_id, achievement, at, event, at))


def achievement_state(conn, player_id):
    launch = conn.execute('SELECT starts_at FROM summoner_achievement_launch WHERE id=1').fetchone()[0]
    earned = {}
    if launch is not None:
        earned = {row['achievement']: row for row in conn.execute(
            'SELECT achievement,reached_at,event FROM summoner_achievements WHERE player_id=?', (player_id,))}
    legacy = conn.execute('SELECT options_json FROM summoner_legacy_options WHERE player_id=?', (player_id,)).fetchone()
    options = {group: {value: {'available': True} for value in values} for group, values in STARTER.items()}
    if legacy:
        for group, value in json.loads(legacy[0]).items():
            options[group][value] = {'available': True}
    cards = []
    formats = [{'name': name, 'done': f'win_{mode}' in earned} for mode, name in FORMATS.items()]
    for key, title, requirement, group, value, label in CATALOG:
        record = earned.get(key)
        available = bool(record) or options[group].get(value, {}).get('available', False)
        options[group][value] = {'available': available, 'achievement': title}
        progress = formats if key == 'all_formats' else (
            [{'name': 'Incontra un avversario che ti batte', 'done': 'revenge_ready' in earned},
             {'name': 'Vinci la rivincita', 'done': bool(record)}] if key == 'revenge' else [])
        cards.append({'id': key, 'title': title, 'requirement': requirement,
                      'reward': {'group': group, 'value': value, 'label': label},
                      'progress': progress, 'unlocked_at': record['reached_at'] if record else None,
                      'event': record['event'] if record else None})
    return {'starts_at': launch, 'items': cards, 'options': options}


class MatchAchievements:
    def __init__(self, conn):
        self.conn = conn
        launch = conn.execute('SELECT starts_at,audit_id FROM summoner_achievement_launch WHERE id=1').fetchone()
        self.starts_at = utc(launch['starts_at']) if launch['starts_at'] else None
        self.audit_id = launch['audit_id']
        self.defeats = defaultdict(set)
        self.formats = defaultdict(set)
        self.awards = {}

    def record(self, match, updates):
        at = match['elo_date']
        if self.starts_at is None or match['elo_audit_id'] <= self.audit_id or utc(at) < self.starts_at:
            return
        mode = 'ffa' if match.get('placements') else 'team' if match.get('team_a') else 'duel'
        for row, change, won, opponent_rating, opponents in updates:
            pid = row['id']
            if not row['active']:
                continue
            names = ', '.join(opponent['name'] for opponent in opponents)
            event = f'{FORMATS[mode]} contro {names}'
            if mode == 'duel':
                opponent = opponents[0]['id']
                if not won:
                    self.defeats[pid].add(opponent)
                    self.awards.setdefault((pid, 'revenge_ready'), (at, event))
                else:
                    if opponent in self.defeats[pid]:
                        self.awards.setdefault((pid, 'revenge'), (at, event))
                    if round(opponent_rating) - round(row['rating'] - change) >= 150:
                        self.awards.setdefault((pid, 'underdog'), (at, event))
            if not won:
                continue
            self.formats[pid].add(mode)
            self.awards.setdefault((pid, f'win_{mode}'), (at, event))
            if len(self.formats[pid]) == len(FORMATS):
                self.awards.setdefault((pid, 'all_formats'), (at, event))
            if mode == 'ffa' and len(match['placements']) == 5:
                self.awards.setdefault((pid, 'five_way'), (at, event))

    def save(self):
        self.conn.executemany('INSERT OR IGNORE INTO summoner_achievements VALUES (?,?,?,?)',
                              ((*key, *proof) for key, proof in self.awards.items()))


def record_last_breath(conn, game, played_at):
    if game.format != 'duel':
        return
    starts_at = conn.execute('SELECT starts_at FROM summoner_achievement_launch WHERE id=1').fetchone()[0]
    if starts_at is None:
        return
    launch = utc(starts_at)
    if game.ended_at < launch:
        return
    winner, = (side for side in game.players if side.name == game.winner)
    opponent, = (side for side in game.players if side.name != game.winner)
    changes = []
    for change in game.changes:
        if change.player == winner.name:
            if change.undo:
                changes.pop()
            else:
                changes.append(change)
    if any(change.at >= launch and change.life - change.delta > 3 and 1 <= change.life <= 3
           for change in changes):
        name = conn.execute('SELECT name FROM players WHERE id=?', (opponent.members[0].id,)).fetchone()[0]
        award(conn, winner.members[0].id, 'last_breath', played_at, 'Duello contro ' + name)
