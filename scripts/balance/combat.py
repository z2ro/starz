"""Combat probe: unit value table and equal-budget duels, resolved by the real battle code.

Usage: python scripts/balance/combat.py [budget in refined alloy + components]
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from starz.data import Catalog  # noqa: E402
from starz.persistent.combat import resolve_battle  # noqa: E402
from starz.simulation import Engine  # noqa: E402

COMBAT_HULLS = ('scout_hull', 'vanguard_hull', 'sentinel_hull', 'aegis_hull', 'spearhead_hull', 'leviathan_hull', 'atlas_hull', 'dominion_hull')
STRUCTURES = ('point_defense', 'orbital_missile_battery', 'heavy_em_cannon', 'orbital_platform')


def side(catalog, name):
    e = Engine.new(catalog, 'STARZ-ALPHA', 0, 1, 1000)
    e.state.planet_id = name
    e.state.universe = {'levels': {}}
    e.state.defenses = {'units': [], 'queue': [], 'ammunition': {}}
    e.state.population_total = 10 ** 6
    e.state.districts.update(solar_field=60)
    return e


def price(item):
    return sum(item.cost.values())


def add_ships(e, hull, count):
    d = e.catalog.get('ships', hull)
    for i in range(count):
        e.state.ships.append({'id': f'{e.state.planet_id}-{hull}-{i:04d}', 'hull_id': hull, 'ready_at': 0, 'crew': d.crew, 'mass': d.mass,
                              'origin_planet_id': e.state.planet_id, 'system_x': e.state.system_x, 'system_y': e.state.system_y})


def add_defenses(e, kind, count):
    d = e.catalog.get('defenses', kind)
    for i in range(count):
        e.state.defenses['units'].append({'id': f'{kind}-{i:04d}', 'type': kind, 'hp': d.hull_points, 'charge': 0})
    if d.ammunition:
        e.state.defenses['ammunition'][d.ammunition] = count * 6


def duel(catalog, attack, defend, budget):
    """``attack`` is a hull; ``defend`` is a hull or a defence structure. Returns (attacker share left, defender share left, attacker won)."""
    a, b = side(catalog, 'attacker'), side(catalog, 'defender')
    na = max(1, round(budget / price(catalog.get('ships', attack))))
    add_ships(a, attack, na)
    if defend in catalog.items['ships']:
        nb = max(1, round(budget / price(catalog.get('ships', defend))))
        add_ships(b, defend, nb)
    else:
        nb = max(1, round(budget / price(catalog.get('defenses', defend))))
        add_defenses(b, defend, nb)
    report = resolve_battle(a, list(a.state.ships), b, 'defender', allow_loot=False)
    left_a = len(a.state.ships) / na
    left_b = (len(b.state.ships) + len(b.state.defenses['units'])) / nb
    return left_a, left_b, bool(a.state.ships) and left_b == 0, len(report['rounds'])


def table(catalog):
    print(f'{"unidade":26}{"custo":>9}{"casco":>7}{"escudo":>8}{"dano":>6}  classe   dano/1000  vida/1000  multiplicadores')
    for kind, keys in (('ships', COMBAT_HULLS), ('defenses', STRUCTURES)):
        for key in keys:
            u = catalog.get(kind, key)
            dmg = (u.weapon_damage + u.carrier_capacity * 5) if kind == 'ships' else u.damage
            shield = u.shield_points if kind == 'ships' else 0
            cls = u.combat_class if kind == 'ships' else ('capital' if u.hull_points >= 300 else 'medium')
            mods = u.weapon_modifiers if kind == 'ships' else u.modifiers
            print(f'{key:26}{price(u):9.0f}{u.hull_points:7.0f}{shield:8.0f}{dmg:6.0f}  {cls:8}{dmg / price(u) * 1000:9.1f}{(u.hull_points + shield) / price(u) * 1000:11.1f}  {mods}')


def matrix(catalog, budget):
    print(f'\nDuelo com orçamento igual ({budget:,.0f}): atacante na linha, defensor na coluna. V = atacante elimina tudo em 6 rodadas; '
          'número = fração do defensor que sobra / fração do atacante que sobra.')
    columns = COMBAT_HULLS + STRUCTURES
    print(' ' * 16 + ''.join(f'{c.replace("_hull", "")[:9]:>11}' for c in columns))
    for attack in COMBAT_HULLS:
        row = ''
        for defend in columns:
            la, lb, won, _ = duel(catalog, attack, defend, budget)
            row += f'{"V " + format(la, ".0%") if won else format(lb, ".0%") + "/" + format(la, ".0%"):>11}'
        print(f'{attack.replace("_hull", ""):16}{row}')


if __name__ == '__main__':
    catalog = Catalog.load(ROOT / 'game_data', ROOT / 'persistent_data')
    table(catalog)
    matrix(catalog, float(sys.argv[1]) if len(sys.argv) > 1 else 1_000_000)
