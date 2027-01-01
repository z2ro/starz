"""Stargrave probe: ``STELLAR_RULES`` (set B), the strength before it and the other sets, resolved by the real battle code.

Usage: python scripts/balance/stargrave.py [minutes between battles]
Budgets are refined alloy + components in Dominion (35,700 each). A campaign repeats six-round battles with what is left
of both sides, an hour apart unless another gap is given: energy comes back. After each battle the owner orders a repair at its
planet, which restores the Stargrave only when it ends before the next battle. The table of the repaired set B gives it all the time it needs.
``*``: more than the 100 ships of one mission, so in the game these are several battles in a row. The game reads combat_rules.py only.
"""
import sys
from multiprocessing import Pool
from unittest.mock import patch
from uuid import UUID

from starz.db import models as m
from starz.db.store import utc
from starz.persistent.combat import resolve_battle, strategic_damage
from starz.persistent.combat_rules import BOMBARD_PREPARATION, STELLAR_RULES, SUBSYSTEMS
from starz.persistent.stargrave import apply_result, combat_units, repair_price, restore
from warfare import BASTION, CATALOG, DEVELOPED, FLEETS, MISSION_LIMIT, SHIELDS_BEFORE, build, charge, edit, lost, military, price, worth

DOMINION = price(CATALOG.get('ships', 'dominion_hull'))
BEFORE = {'structural_hp': 5_000, 'shield_capacity': 2_000, 'subsystem_hp': 1_000, 'weapon_damage': 300, 'weapon_energy': 100, 'shield_energy': 20, 'bombard_damage': 1_000}
SETS = {
    'antes': BEFORE,
    'A paridade': {**BEFORE, 'structural_hp': 80_000, 'shield_capacity': 20_000, 'subsystem_hp': 16_000, 'weapon_damage': 2_500},
    'B fortaleza': {},  # Chosen on 31/12/2026: the rules of the game.
    'C cerco': {**BEFORE, 'structural_hp': 16_000, 'shield_capacity': 6_000, 'subsystem_hp': 2_000, 'weapon_damage': 700, 'bombard_damage': 4_000, 'bombard_energy': 3_000},
}
HULLS = {'só Dominion': {'dominion_hull': 1}, 'mista': FLEETS['mista'], 'até tier III': FLEETS['até tier III']}
UNLOCKS = {'fire_control_doctrine': 1, 'shield_disruption': 1, 'fleet_coordination': 1, 'containment_warfare': 1}
UNIT = str(UUID(int=1))
GAP = 3600  # Seconds between battles.
REPAIRED = 3 * 86400  # Enough for any repair: the time of one phase of the construction.


def stargrave():
    return m.StellarUnit(id=UUID(int=1), universe_id=UUID(int=2), source_id=UUID(int=3), project_id=UUID(int=4), empire_id=UUID(int=5), system_id=UUID(int=6),
                         planet_id=None, state='operational', created_at=utc(1000), stocks={}, payload={
                             'hp': STELLAR_RULES['structural_hp'], 'shield': STELLAR_RULES['shield_capacity'], 'energy': STELLAR_RULES['energy_capacity'],
                             'energy_at': 1000, 'subsystems': dict.fromkeys(SUBSYSTEMS, STELLAR_RULES['subsystem_hp'])})


def campaign(fleet, budget, prepared=False, battles=20, levels=None):
    """Fleet attacks the Stargrave in orbit until one side cannot go on. Returns (rounds, share of the fleet lost, state, row, crowded)."""
    a, value = build('attacker', fleet, budget * DOMINION, {**(UNLOCKS if prepared else {}), **(levels or {})})
    d, _ = build('defender', {}, 0)
    row, rounds, gone, crowded = stargrave(), 0, 0, '*' if len(a.state.ships) > MISSION_LIMIT else ''
    for battle in range(1, battles + 1):
        config = {'target_stellar_id': UNIT, 'target_subsystem': 'weapons' if row.payload['subsystems']['weapons'] > 0 else 'containment'} if prepared else None
        now = 1000 + battle * GAP
        units = combat_units([row], d, now)
        report = resolve_battle(a, list(a.state.ships), d, 'defender', config=config, stellar_defenders=units, planet_defenses=False, allow_loot=False)
        apply_result([row], units, now)
        rounds += len(report['rounds'])
        gone += lost(report, 'attacker')
        if row.state in ('sealed_wreck', 'incapacitated') or not a.state.ships: break
        repair(row, now, GAP)
    return rounds, gone / value, row.state, row, crowded


def repair(row, now, gap):
    """The owner orders a repair as soon as the battle ends. The next battle ends one that is not done. Returns its price and seconds."""
    cost, seconds = repair_price(row.payload)
    if any(cost.values()) and seconds <= gap: restore(row, now + seconds)
    return sum(cost.values()), seconds


def repaired_cell(fleet, budget, prepared):
    """One battle against a whole Stargrave, as each one is when the pause is long enough: what it costs each side."""
    a, value = build('attacker', HULLS[fleet], budget * DOMINION, UNLOCKS if prepared else {})
    d, _ = build('defender', {}, 0)
    row, now, gone, paid, hours = stargrave(), 1000, [], [], []
    for _ in range(3):
        ships, health = list(a.state.ships), dict(a.state.universe.get('ship_health', {}))
        now += REPAIRED
        units = combat_units([row], d, now)
        config = {'target_stellar_id': UNIT, 'target_subsystem': 'weapons'} if prepared else None
        report = resolve_battle(a, list(a.state.ships), d, 'defender', config=config, stellar_defenders=units, planet_defenses=False, allow_loot=False)
        apply_result([row], units, now)
        if row.state == 'sealed_wreck': return f'destruída em 1 batalha, frota -{lost(report, "attacker") / DOMINION:.1f}'
        price, seconds = repair(row, now, REPAIRED)
        gone.append(lost(report, 'attacker')); paid.append(price); hours.append(seconds / 3600)
        a.state.ships = ships  # A fleet of the same size comes again.
        a.state.universe['ship_health'] = health
    assert len(set(paid)) == len(set(gone)) == 1, 'A repaired Stargrave must meet the same fleet in the same way.'
    return f'frota -{gone[0] / DOMINION:.1f}, conserto {paid[0] / DOMINION:.1f} em {hours[0]:.0f} h{"*" if len(ships) > MISSION_LIMIT else ""}'


def duel_cell(name, fleet, budget, prepared):
    with patch.dict(STELLAR_RULES, SETS[name]):
        rounds, gone, state, _, crowded = campaign(HULLS[fleet], budget, prepared)
        first = campaign(HULLS[fleet], budget, prepared, 1)[3].payload['hp'] / STELLAR_RULES['structural_hp']
        end = {'sealed_wreck': 'destruída', 'incapacitated': 'incapaz'}.get(state, 'vence')
        return f'{end} {rounds}r, frota -{gone:.0%}, 1ª: {first:.0%}{crowded}'


def least(name, fleet, prepared, battles, levels=None):
    """Smallest budget tried, in Dominion (steps of 2 from 20 and of 5 from 60), that ends the Stargrave in ``battles`` battles, and what it loses."""
    with patch.dict(STELLAR_RULES, SETS[name]):
        for budget in (*range(1, 20), *range(20, 60, 2), *range(60, 205, 5)):
            rounds, gone, state, _, crowded = campaign(HULLS[fleet], budget, prepared, battles, levels)
            if state in ('sealed_wreck', 'incapacitated'):
                return f'{budget}{crowded} (perde {gone * budget:.1f}; {rounds}r)'
    return '> 200'


def science(fleet, prepared, level, keys, before):
    """``least`` in 20 battles against the set of the game for a fleet with these technologies; ``before``: Escudos at 7% a level."""
    with edit('technologies', 'shields', **({'effects': SHIELDS_BEFORE} if before else {})):
        return least('B fortaleza', fleet, prepared, 20, military(level, keys))


def siege(name, budget):
    """The Stargrave attacks a planet whose defences cost ``budget`` Dominion."""
    with patch.dict(STELLAR_RULES, SETS[name]):
        a, _ = build('attacker', {}, 0)
        d, value = build('defender', BASTION, budget * DOMINION)
        row, rounds, gone = stargrave(), 0, 0
        for battle in range(1, 41):
            now = 1000 + battle * GAP
            units = combat_units([row], a, now)
            report = resolve_battle(a, [], d, 'defender', stellar_attackers=units, allow_loot=False)
            apply_result([row], units, now)
            rounds += len(report['rounds'])
            gone += lost(report, 'defender')
            repair(row, now, GAP)
            charge(d)  # Ten minutes refill the planetary shield.
            if report['outcome'] != 'draw': break
        end = {'attacker': 'planeta cai', 'defender': 'destruída'}.get(report['outcome'], 'sem fim')
        return f'{end} {rounds}r, casco {row.payload["hp"] / STELLAR_RULES["structural_hp"]:.0%}, defesas -{gone / value:.0%}'


def bombardment(name):
    with patch.dict(STELLAR_RULES, SETS[name]):
        d, _ = build('defender', {}, 0)
        d.state.districts = dict(DEVELOPED)
        levels, value = sum(DEVELOPED.values()), worth(DEVELOPED)
        report = strategic_damage(build('attacker', {}, 0)[0], d, STELLAR_RULES['bombard_damage'])
        rules = STELLAR_RULES
        return (f'{sum(report["infrastructure_losses"].values())} de {levels} níveis a cada {BOMBARD_PREPARATION["intermediate"] / 3600:.0f} h',
                f'{(value - worth(d.state.districts)) / DOMINION:.1f} Dominion',
                f'{(rules["energy_capacity"] - rules["containment_floor"]) // rules["bombard_energy"]} por carga',
                f'{6 * (rules["weapon_energy"] + rules["shield_energy"]):,} por batalha', f'{(rules["energy_capacity"] - rules["containment_floor"]) / rules["energy_regen"] / 3600:.1f} h')


def show(title, columns, rows, width=38):
    print(f'\n## {title}\n{"":32}' + ''.join(f'{c:>{width}}' for c in columns))
    for label, cells in rows: print(f'{label:32}' + ''.join(f'{c:>{width}}' for c in cells))


def main():
    print(f'Conjuntos; {GAP / 60:g} minutos entre batalhas')
    for name, change in SETS.items(): print(f'{name:14}{ {k: (STELLAR_RULES | change)[k] for k in STELLAR_RULES} }')
    with Pool(8) as pool:
        budgets = (10, 20, 40, 60)
        cases = [(name, fleet, prepared) for name in SETS for fleet, prepared in (('só Dominion', False), ('mista', False), ('mista', True), ('até tier III', True))]
        label = lambda name, fleet, prepared: f'{name}: {fleet}{" + contramed." if prepared else ""}'
        cells = pool.starmap(duel_cell, [(n, f, b, p) for n, f, p in cases for b in budgets], chunksize=1)
        show('Frota ataca a Stargrave até o fim: rodadas, perda da frota, casco da Stargrave depois da primeira batalha', [f'{b} Dominion' for b in budgets],
             [(label(*case), cells[i * 4:i * 4 + 4]) for i, case in enumerate(cases)])
        cells = pool.starmap(least, [(*case, battles) for case in cases for battles in (1, 3, 20)], chunksize=1)
        show('Menor orçamento, em Dominion, que a para', ['em 1 batalha', 'em até 3', 'em até 20'], [(label(*case), cells[i * 3:i * 3 + 3]) for i, case in enumerate(cases)])
        columns = [(level, keys) for level in (0, 1, 2, 5) for keys in (('shields',), ('weapons', 'armor', 'shields'))]
        rows = [(fleet, prepared, before) for fleet, prepared in (('só Dominion', False), ('mista', False), ('mista', True)) for before in (True, False)]
        cells = pool.starmap(science, [(f, p, level, keys, before) for f, p, before in rows for level, keys in columns], chunksize=1)
        show('Menor orçamento, em Dominion, que para o conjunto B em até 20 batalhas, com a tecnologia da frota', [f'{"Escudos" if len(k) == 1 else "as três"} {n}' for n, k in columns],
             [(f'{f}{" + contramed." if p else ""}, {"7%" if before else "25%"}', cells[i * 8:i * 8 + 8]) for i, (f, p, before) in enumerate(rows)], 25)
        cases = [(fleet, prepared) for name, fleet, prepared in cases if name == 'B fortaleza']
        sizes = (*budgets, 100, 150)
        cells = pool.starmap(repaired_cell, [(f, b, p) for f, p in cases for b in sizes], chunksize=1)
        show('Conjunto B consertado por inteiro entre as batalhas: o que cada batalha custa a cada lado, em Dominion', [f'{b} Dominion' for b in sizes],
             [(f'{f}{" + contramed." if p else ""}', cells[i * 6:i * 6 + 6]) for i, (f, p) in enumerate(cases)])
        cells = pool.starmap(siege, [(n, b) for n in SETS for b in budgets], chunksize=1)
        show('Stargrave ataca um planeta com defesa mista', [f'{b} Dominion' for b in budgets], [(n, cells[i * 4:i * 4 + 4]) for i, n in enumerate(SETS)], 46)
        show('Bombardeio de um planeta de 94 níveis, sem defesas, e energia', ['níveis perdidos', 'valor perdido', 'bombardeios', 'energia', 'recarga'], list(zip(SETS, map(bombardment, SETS))))


if __name__ == '__main__':
    if len(sys.argv) > 1: GAP = float(sys.argv[1]) * 60
    main()
