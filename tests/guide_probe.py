"""Is some advice of the screens an order that the server refuses?

Players with habits of their own play a new empire at random, only with orders that the rules accept, and wait for minutes to days. At
some moments the real functions of the screens (tests/guide_probe.mjs) say what they advise, for each step of the guide that is not done,
so also for each choice of skipped steps, and for Visão geral, Colônias and the end of the guide. Each advice is then ordered from the
engine. Findings: an order that is refused, and a wait for an order that the server takes now. From the last moment of each player
somebody does what the guide says and nothing else, until its end or for 30 days.
Needs node and node_modules. Usage: PYTHONPATH=.:tests python tests/guide_probe.py [players] [first seed] [--no-follow]
"""
import json
import os
import random
import re
import subprocess
import sys
import tempfile
import warnings
from collections import Counter
from copy import deepcopy
from itertools import product
from math import dist
from multiprocessing import Pool
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

sys.path[:0] = [str(Path(__file__).parents[1] / 'scripts' / 'balance')]
from newcomers import recruit, tries  # noqa: E402
from simulate import remembered_effects  # noqa: E402
from starz import api  # noqa: E402
from starz.data import DataValidationError  # noqa: E402
from starz.defenses import build_defense  # noqa: E402
from starz.progression import research_quote  # noqa: E402
from starz.simulation import Engine  # noqa: E402
from tests.universe_state import HOME, dispatch, new_engine, universe_catalog  # noqa: E402

FOLLOW = '--no-follow' not in sys.argv  # Twice as quick without.
MINUTE, HOUR, DAY = 60, 3600, 86400
BASE = ('solar_field', 'orbital_shipyard', 'civil_district', 'solar_field', 'ore_extractor', 'research_lab', 'processor', 'volatile_well', 'fuel_refinery')
NEAR = [(HOME[0] + x, HOME[1] + y) for x, y in product(range(-3, 4), repeat=2) if x or y]


def explore(engine):
    """A Horizon to the nearest system that is dark on the map."""
    s = engine.state
    flying = {id for f in s.fleets if f['status'] == 'TRANSIT' for id in f['ship_ids']}
    ships = [ship for ship in s.ships if ship['hull_id'] == 'scout_hull' and ship['id'] not in flying and ship['ready_at'] <= s.last_updated]
    dark = sorted((place for place in NEAR if f'{place[0]}:{place[1]}' not in s.system_knowledge), key=lambda place: dist(place, HOME))
    if not ships or not dark:
        raise DataValidationError('Nenhuma Horizon livre.')
    # One that stands at home goes before one that is parked elsewhere.
    away = {id for f in s.fleets if (f['x'], f['y']) != HOME for id in f['ship_ids']}
    dispatch(engine, *dark[0], [min(ships, key=lambda ship: ship['id'] in away)['id']], 'SURVEY')['operation'] = 'SURVEY'


def turn(engine, fleet, seconds):
    """``send_home`` in starz/persistent/service.py."""
    now = engine.state.last_updated
    fleet.update(status='TRANSIT', mission='MOVE', operation='RETURN', destination_x=HOME[0], destination_y=HOME[1], departure_at=now, arrival_at=now + seconds, fuel_reserve=max(0, fleet['fuel_reserve'] - fleet['fuel_cost']))


def wait(engine, until):
    """Time goes on, and ``resolve`` in starz/persistent/service.py turns an exploration round and takes a fleet home."""
    while stamp := min((f['arrival_at'] for f in engine.state.fleets if f['status'] == 'TRANSIT' and f['arrival_at'] <= until), default=None):
        landing = [fleet for fleet in engine.state.fleets if fleet['status'] == 'TRANSIT' and fleet['arrival_at'] == stamp]
        engine.advance(stamp)
        for fleet in landing: arrive(engine, fleet, fleet['operation'])
    engine.advance(until)


def arrive(engine, fleet, doing):
    if doing == 'SURVEY':
        fleet['explored'] = True
        turn(engine, fleet, fleet['arrival_at'] - fleet['departure_at'])
    else:
        fleet['operation'] = 'MOVE'
        if doing == 'RETURN':
            engine.state.universe['fleet_planets'][fleet['id']] = 'home'
            if fleet.get('explored'): engine.first('return')


def life(catalog, seed):
    """Plays one empire and stops at some moments, with the engine as it is then."""
    chance, e = random.Random(seed), new_engine(catalog, bare=True)
    s = e.state
    likes = {act: chance.choice((0, .3, 1, 4)) for act in ('build', 'demolish', 'ship', 'recruit', 'research', 'defense', 'explore', 'move', 'recall', 'lose')} | {'wait': 1, 'raid': chance.choice((0, 0, 0, .3))}
    buildings = [key for key in catalog.items['districts'] if key != 'orbital_battery']
    favourite, crowded = chance.sample(buildings, 3), chance.random() < .5
    if crowded:  # Half of them build, arm and crew for days without more people, until nobody is free.
        likes |= {'build': chance.choice((1, 4)), 'demolish': chance.choice((0, 0, .3)), 'recruit': chance.choice((0, 0, .3)), 'ship': chance.choice((0, 2, 5)), 'defense': chance.choice((0, 2)), 'lose': chance.choice((0, 0, .3))}
        favourite = chance.choice((['solar_field', 'orbital_shipyard', 'processor'], ['solar_field', 'processor', 'research_lab'], ['solar_field', 'fuel_refinery', 'volatile_well']))
    hulls = chance.choice((['wayfarer_hull'], ['wayfarer_hull'] * 5 + ['scout_hull'])) if crowded else ['scout_hull', 'scout_hull', 'wayfarer_hull']
    if crowded or chance.random() < .6:  # These follow the guide for a while, so that its later steps come up too.
        for key in BASE[:chance.randint(1, len(BASE))]:
            if tries(lambda: e.build(key, s.last_updated)): wait(e, s.construction[-1]['complete_at'])
    pauses = (HOUR, 6 * HOUR, DAY) if crowded else chance.choice(((MINUTE, 10 * MINUTE), (10 * MINUTE, HOUR, 6 * HOUR), (HOUR, 6 * HOUR, DAY)))
    orders = {
        'build': lambda: e.build(chance.choice((*buildings, *BASE, *favourite * 3)), s.last_updated), 'demolish': lambda: e.demolish(chance.choice(buildings), s.last_updated),
        'ship': lambda: e.build_ship(chance.choice(hulls), now=s.last_updated), 'recruit': lambda: recruit(e, chance.choice((1, 10, 10, 50))),
        'research': lambda: e.research(chance.choice([t.id for t in catalog.items['technologies'].values() if t.tier == 1]), s.last_updated),
        'defense': lambda: build_defense(e, 'point_defense', chance.choice((1, 5, 20))), 'explore': lambda: explore(e), 'move': lambda: move(e, chance), 'recall': lambda: recall(e), 'lose': lambda: lose(e, chance),
        'raid': lambda: s.stocks.update({key: n * chance.choice((0, .1, 1)) for key, n in s.stocks.items()}), 'wait': lambda: None}
    stops = {0, *chance.sample(range(1, 70), 7)} if seed % 20 == 0 else set(chance.sample(range(1, 70), 7))
    for turn_ in range(70):
        if turn_ in stops: yield e
        act = chance.choices(list(likes), list(likes.values()))[0]
        tries(orders[act])
        if act == 'wait' or chance.random() < .2: wait(e, s.last_updated + chance.choice(pauses))


def move(engine, chance):
    """A Horizon that is parked in another system."""
    ship = next((ship for ship in engine.state.ships if ship['hull_id'] == 'scout_hull'), None)
    if not ship: raise DataValidationError('Nenhuma Horizon.')
    dispatch(engine, HOME[0] + chance.choice((-1, 1)), HOME[1], [ship['id']], 'MOVE')['operation'] = 'MOVE'


def recall(engine):
    fleet = next((f for f in engine.state.fleets if f.get('operation') in ('SURVEY', 'MOVE') and (f['status'] == 'TRANSIT' or (f['x'], f['y']) != HOME) and f['fuel_reserve'] >= f['fuel_cost']), None)
    if not fleet: raise DataValidationError('Frota sem ordem retornável.')
    turn(engine, fleet, max(1, engine.state.last_updated - fleet['departure_at'] if fleet['status'] == 'TRANSIT' else fleet['arrival_at'] - fleet['departure_at']))


def lose(engine, chance):
    """A ship that a battle destroyed."""
    s = engine.state
    if not s.ships: raise DataValidationError('Nenhuma nave.')
    ship = s.ships.pop(chance.randrange(len(s.ships)))
    for fleet in s.fleets: fleet['ship_ids'] = [id for id in fleet['ship_ids'] if id != ship['id']]
    s.fleets = [fleet for fleet in s.fleets if fleet['ship_ids']]


def follow(engine):
    """Does what the guide says. None at its end, or what it still says after 30 days."""
    s, end = engine.state, engine.state.last_updated + 30 * DAY
    while s.last_updated < end:
        advice = next((a for a in SCREENS.advice(engine) if a['where'] in STEPS), None)
        if advice is None: return None
        order = asked(advice['path'], advice['text'])
        if advice['text'].startswith('Nenhuma Horizon está') and tries(lambda: recall(engine)): continue
        if order and 'Enquanto isso' not in advice['text']: carry_out(engine, *order)
        else: wait(engine, max(s.last_updated + 1, min(advice.get('until') or end, s.last_updated + HOUR)))
    return advice['text']


def takes(engine, order):
    """Why the server refuses this order now, or None. Nothing of it stays."""
    try: order(Engine(engine.catalog, deepcopy(engine.state)))
    except DataValidationError as refusal: return str(refusal)


def asked(path, text):
    """The order that a link stands for, or None where the advice is to wait, to gather resources or only to look."""
    url = urlsplit(path)
    ask = {key: value[0] for key, value in parse_qs(url.query).items()}
    if re.search(r'Pode fechar o jogo|está chegando|volta em|está em viagem', text) and 'Enquanto isso' not in text: return None
    if 'building' in ask: return ('demolish' if 'Demola' in text else 'build', ask['building'])
    if ask.get('section') == 'population': return ('recruit', 10)
    if url.path == '/research': return ('research', ask.get('tech'))
    return {'/shipyard': ('ship', None), '/galaxy': ('explore', None)}.get(url.path)


def carry_out(e, kind, key):
    now = e.state.last_updated
    {'build': lambda: e.build(key, now), 'demolish': lambda: e.demolish(key, now), 'recruit': lambda: recruit(e, key), 'research': lambda: e.research(key, now), 'ship': lambda: e.build_ship(now=now), 'explore': lambda: explore(e)}[kind]()


def place(engine, kind, key):
    now = engine.state.last_updated
    if kind == 'research' and key is None:  # "Escolha uma pesquisa": one of them must be taken.
        refusals = [takes(engine, lambda e: e.research(tech, now)) for tech in engine.catalog.items['technologies']]
        return None if None in refusals else 'nenhuma pesquisa é aceita'
    return takes(engine, lambda e: carry_out(e, kind, key))


# The order of each step once its installations stand.
STEPS = ('energy', 'ship', 'base', 'mission', 'research', 'industry', 'return')
OWN = {'ship': ('ship', None), 'research': ('research', 'energy_engineering'), 'mission': ('explore', None)}


class Screens:
    """The functions of the screens, in a process of node."""
    def __init__(self, catalog, bundle):
        self.node = subprocess.Popen(['node', bundle], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
        self.ask({key: [item.model_dump(mode='json') for item in items.values()] for key, items in catalog.items.items()})

    def ask(self, value):
        self.node.stdin.write(json.dumps(value) + '\n')
        self.node.stdin.flush()
        return json.loads(self.node.stdout.readline())

    def advice(self, engine):
        quotes = [research_quote(engine.catalog, engine.state, tech) for tech in engine.catalog.items['technologies']]
        return self.ask({**json.loads(json.dumps(api.state_snapshot(engine))), 'research_quotes': quotes})


def bundle(folder):
    out = str(Path(folder) / 'screens.mjs')
    subprocess.run(['node_modules/.bin/esbuild', os.environ.get('GUIDE_PROBE_SCREENS', 'tests/guide_probe.mjs'), '--bundle', '--platform=node', '--format=esm', '--log-level=error', '--banner:js=import {createRequire} from "node:module";const require=createRequire(import.meta.url);', f'--outfile={out}'], check=True)
    return out


def judge(engine, advices):
    """(finding or None, the order or None) of each advice."""
    for advice in advices:
        order = asked(advice['path'], advice['text'])
        own = ('build', advice['missing']) if advice.get('missing') else OWN.get(advice['where'])
        refusal = place(engine, *order) if order else None
        if refusal: yield 'refused', order, refusal, advice
        # A Horizon that is parked in another system may explore that one: Frotas shows it.
        elif not order and own and place(engine, *own) is None and not advice['text'].startswith('Nenhuma Horizon está'): yield 'waits for nothing', own, '', advice
        else: yield None, order, '', advice


def short(engine):
    """What this state has too little of, for the counts."""
    s, c = engine.state, engine.capacities()
    levels = lambda key: s.districts.get(key, 0)
    return [name for name, yes in {
        'people': c['available_population'] < 10, 'houses': s.population_total + 10 > 100 + 80 * levels('civil_district'), 'energy': c['energy_generation'] - c['energy_consumption'] < 2,
        'alloy': s.stocks['refined_alloy'] < 840, 'volatiles': s.stocks['volatiles'] < 400, 'fuel': s.stocks['ion_fuel'] < 10, 'no team': c['construction_slots_available'] < 1,
        'no shipyard': not levels('orbital_shipyard'), 'no ship': not s.ships, 'no solar field': not levels('solar_field'), 'a full store': any(s.stocks.get(key, 0) >= n for key, n in engine.storage_limits().items()),
        'later than a day': s.last_updated > DAY}.items() if yes]


def play(seed):
    """The states of one player with their advices, and what the guide still says to who follows it from the last one."""
    rows = []
    for stop, engine in enumerate(life(CATALOG, seed)):
        advices, last = SCREENS.advice(engine), Engine(CATALOG, deepcopy(engine.state))
        rows.append((seed, stop, engine.state.last_updated / HOUR, short(engine), [(kind, order, refusal, advice['where'], advice['text'], advice['path']) for kind, order, refusal, advice in judge(engine, advices)]))
    try: stuck = FOLLOW and follow(last)
    except DataValidationError as refusal: stuck = f'recusado: {refusal}'
    return rows, (seed, stuck)


def begin(path):
    global CATALOG, SCREENS
    warnings.filterwarnings('ignore', module='pydantic')  # The effect of a research makes a float of a number of workers.
    CATALOG = universe_catalog()
    SCREENS = Screens(CATALOG, path)
    remembered_effects().__enter__()


def main():
    given = [int(value) for value in sys.argv[1:] if value.isdigit()]
    players, first = *given, *(300, 0)[len(given):]
    with tempfile.TemporaryDirectory() as folder, Pool(min(4, os.cpu_count() or 1), begin, (bundle(folder),)) as pool:
        played = list(pool.imap_unordered(play, range(first, first + players), chunksize=5))
    states, stuck = [row for rows, _ in played for row in rows], [end for _, end in played if end[1]]
    said = [(seed, stop, hour, *one) for seed, stop, hour, _, advices in states for one in advices]
    found = sorted(one for one in said if one[3])
    print(f'{players} players, {len(states)} states, {len(said)} advices, {sum(bool(one[4]) for one in said)} of them orders: {len(found)} findings in {len({one[:2] for one in found})} states.')
    if FOLLOW: print(f'{players - len(stuck)} of {players} came to the end of the guide from their last state, by what it says alone.', *stuck[:8], sep='\n  ')
    print('States short of:', dict(Counter(name for state in states for name in state[3]).most_common()))
    print('Advices by place:', dict(Counter(one[6] for one in said)))
    print('Findings by place:', dict(Counter(f'{one[6]}: {one[3]}' for one in found).most_common()))
    examples = {}
    for one in found: examples.setdefault((one[6], one[3], re.sub(r'[\d.,]+', '#', one[5])[:40], one[7][:70]), one)
    for seed, stop, hour, kind, order, refusal, where, text, path in list(examples.values())[:40]: print(f'  {seed}/{stop} {hour:.1f} h · {where} · {kind} {order} {refusal} · {text} → {path}')
    if os.environ.get('GUIDE_PROBE_TEXTS'):
        texts = Counter((one[6], re.sub(r'[\d.,]*\d(d|h|min|s)?( \d+(h|min))*', '#', one[7]), one[8]) for one in said)
        for (where, text, path), n in sorted(texts.items()): print(f'{n:6} {where} · {text} → {path}')
    return not found


if __name__ == '__main__':
    sys.exit(0 if main() else 1)
