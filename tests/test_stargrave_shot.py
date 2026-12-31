"""The shot of a Stargrave goes on from ship to ship with the damage that is left."""
import unittest
from unittest.mock import patch

from starz.data import Catalog
from starz.persistent import combat
from starz.persistent.combat import apply_hits, plans, resolve_battle
from starz.persistent.combat_rules import STELLAR_RULES, SUBSYSTEMS
from test_combat3 import engine, ship, unit


def star(identity='star', energy=10_000, **extra):
    return {'id': identity, 'type': 'stargrave', 'kind': 'stellar', 'class': 'capital', 'hp': STELLAR_RULES['structural_hp'],
            'shield': STELLAR_RULES['shield_capacity'], 'subsystems': dict.fromkeys(SUBSYSTEMS, STELLAR_RULES['subsystem_hp']),
            'energy': energy, 'state': 'operational', 'damage': STELLAR_RULES['weapon_damage'], 'armor': STELLAR_RULES['armor'],
            'modifiers': {}, '_weapon_energy': STELLAR_RULES['weapon_energy'], **extra}


def structure(identity, hp, **extra):
    return unit(identity, 'orbital_platform', kind='defense', hp=hp, **extra)


class Shot(unittest.TestCase):
    def shoot(self, *targets, shooters=None, profile=(1, 1), **options):
        """One salvo of a Stargrave. Returns the ids that it hit in order, the hull that is left of each target, the result and the shots."""
        shooters, shots = shooters or [star()], []
        hits = plans(shooters, list(targets), {}, profile=profile, telemetry=shots, **options)
        result = apply_hits(hits, targets, [t for t in targets if t.get('pool', 0) > 0], profile=profile)
        return [h[0]['id'] for h in hits], {t['id']: round(t['hp'], 6) for t in targets}, result, shots

    def test_one_shot_destroys_small_ships_from_the_lowest_hull_with_their_armor(self):
        source = star()
        hit, left, result, shots = self.shoot(unit('d', hp=600, armor=2), unit('b', hp=400), unit('e', hp=1000), unit('a', hp=300),
                                              unit('c', hp=500), shooters=[source])
        self.assertEqual(hit, ['a', 'b', 'c', 'd', 'e'])
        self.assertEqual(left, {'a': 0, 'b': 0, 'c': 0, 'd': 0, 'e': 900})
        self.assertEqual(source['energy'], 9_600)
        self.assertAlmostEqual(result['damage'], 2_500, places=3)
        self.assertAlmostEqual(result['hull_damage'], 1_900, places=3)
        self.assertEqual(shots, [{'source_id': 'star', 'intended_target_id': 'a', 'effective_target_id': 'a', 'redirected': False, 'also_hit': 4}])

    def test_it_stops_at_a_great_ship(self):
        hit, left, *_ = self.shoot(unit('small', hp=100), unit('great', hp=5_000), unit('behind', hp=6_000))
        self.assertEqual((hit, left), (['small', 'great'], {'small': 0, 'great': 2_600, 'behind': 6_000}))

    def test_the_shield_of_each_ship_on_the_way_takes_its_part(self):
        ships = unit('a', hp=100, shield=400), unit('b', hp=300, shield=200), unit('c', hp=2_000, shield=1_000)
        hit, left, result, _ = self.shoot(*ships)
        self.assertEqual((hit, left), (['a', 'b', 'c'], {'a': 0, 'b': 0, 'c': 1_500}))
        self.assertEqual([s['shield'] for s in ships], [0, 0, 0])
        self.assertAlmostEqual(result['shield_absorbed'], 1_600, places=3)

    def test_exactly_enough_for_the_last_one_destroys_it_and_nothing_goes_on(self):
        hit, left, *_ = self.shoot(unit('a', hp=1_000), unit('b', hp=1_500), unit('c', hp=1_600))
        self.assertEqual((hit, left), (['a', 'b'], {'a': 0, 'b': 0, 'c': 1_600}))
        # Seventy parts that are not exact in binary: 2,500 in all, and one more ship.
        ships = [unit(f'{i:02}', hp=2_500 / 70 / 1.35 / 2, shield=2_500 / 140, armor=1.35) for i in range(70)]
        hit, left, *_ = self.shoot(*ships, unit('more', hp=50))
        self.assertEqual((len(hit), left['more'], [s for s in ships if s['hp'] > 0]), (70, 50, []))

    def test_the_last_ship_of_a_fleet_ends_the_shot(self):
        hit, left, result, shots = self.shoot(unit('only', hp=100))
        self.assertEqual((hit, left, result['damage'], result['hull_damage']), (['only'], {'only': 0}, 2_500, 100))
        self.assertNotIn('also_hit', shots[0])
        hit, _, result, _ = self.shoot(unit('a', hp=100), unit('b', hp=200))
        self.assertEqual(hit, ['a', 'b'])
        self.assertAlmostEqual(result['damage'], 2_500, places=3)

    def test_a_structure_ends_the_shot_and_is_passed_over_between_ships(self):
        hit, left, *_ = self.shoot(structure('first', 50), unit('ship', hp=100), structure('second', 60))
        self.assertEqual((hit, left), (['first'], {'first': 0, 'ship': 100, 'second': 60}))
        hit, left, *_ = self.shoot(unit('a', hp=10), structure('wall', 50), unit('b', hp=100))
        self.assertEqual((hit, left), (['a', 'b'], {'a': 0, 'wall': 50, 'b': 0}))
        hit, left, *_ = self.shoot(unit('a', hp=10), structure('wall', 50))
        self.assertEqual((hit, left), (['a'], {'a': 0, 'wall': 50}))

    def test_the_planetary_shield_is_paid_once(self):
        hit, left, result, _ = self.shoot(unit('a', hp=100), unit('b', hp=5_000), structure('generator', 9_000, pool=1_000))
        self.assertEqual((hit, left['a'], left['b'], result['shield_absorbed']), (['a', 'b'], 0, 3_600, 1_000))

    def test_the_profile_of_the_attacker_counts_on_the_whole_way(self):
        # 500 of shield take 400 of the shot and 100 of hull take 125; 1,975 are left, 1,580 of hull.
        hit, left, *_ = self.shoot(unit('a', hp=100, shield=500), unit('b', hp=5_000), profile=(1.25, .8))
        self.assertEqual((hit, left), (['a', 'b'], {'a': 0, 'b': 3_420}))

    def test_the_doctrine_chooses_the_next_ship_too(self):
        ships = lambda: (unit('light', hp=10), unit('capital', cls='capital', hp=1_000), unit('great', cls='capital', hp=1_200))
        self.assertEqual(self.shoot(*ships(), doctrine='rupture')[0], ['capital', 'great', 'light'])
        self.assertEqual(self.shoot(*ships())[0], ['light', 'capital', 'great'])

    def test_an_aimed_shot_ends_at_the_subsystem_and_a_shot_without_aim_goes_on(self):
        for part, expected in (('weapons', ['enemy']), ('containment', ['a', 'b'])):  # The containment is still covered.
            with self.subTest(part=part):
                hit, left, _, shots = self.shoot(unit('a', hp=10), unit('b', hp=20), star('enemy'),
                                                 aim={'target_stellar_id': 'enemy', 'target_subsystem': part})
                self.assertEqual(hit, expected)
                self.assertEqual((len(shots), left['enemy']), (1, 160_000))
                self.assertEqual(shots[0].get('aimed_shot_fallback'), None if part == 'weapons' else 'target_ineligible')

    def test_each_escort_takes_its_part_before_the_ship_behind_it(self):
        fleet = lambda: (unit('support', hp=10), unit('v1', 'vanguard_hull', hp=100), unit('v2', 'vanguard_hull', hp=100))
        hit, left, _, shots = self.shoot(*fleet(), escorts=True)
        self.assertEqual((hit, set(left.values())), (['v1', 'v2', 'support'], {0}))
        self.assertEqual([(s['intended_target_id'], s['effective_target_id'], s['redirected'], s['also_hit']) for s in shots], [('support', 'v1', True, 2)])
        # An escort that already covered a shot of this salvo does not cover the Stargrave's.
        self.assertEqual(self.shoot(*fleet()[:2], escorts=True, shooters=[unit('cannon', damage=5), star()])[0], ['v1', 'support', 'v1'])

    def test_ships_beside_the_stargrave_shoot_as_before_and_leave_it_what_is_left(self):
        hit, left, _, shots = self.shoot(unit('a', hp=100), unit('b', hp=3_000), shooters=[unit('x', damage=90), star()])
        self.assertEqual((hit, left, len(shots)), (['a', 'a', 'b'], {'a': 0, 'b': 510}, 2))

    def test_no_other_unit_passes_through(self):
        for shooter in (unit('s', 'dominion_hull', damage=2_500), structure('s', 100, damage=2_500)):
            for options in ({}, {'escorts': True}, {'profile': (1.25, .8)}):
                self.assertEqual(self.shoot(unit('a', hp=10), unit('b', hp=20), shooters=[shooter], **options)[0], ['a'])

    def test_with_energy_for_one_shot_it_is_one_shot(self):
        source = star(energy=1_400)
        targets = [unit(str(i), hp=1_000) for i in range(4)]
        self.assertEqual(len(plans([source], targets, {})), 3)
        self.assertEqual((source['energy'], plans([source], targets, {})), (1_000, []))


class Battle(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = Catalog.load('game_data', 'persistent_data')

    def fight(self, attacks, ships=120):
        """A Stargrave alone against Horizon ships."""
        a, d, unit_ = engine(self.catalog, 'a'), engine(self.catalog, 'd'), star()
        fleet = d if attacks else a
        for i in range(ships): ship(fleet, 'scout_hull', f's{i:03}')
        report = resolve_battle(a, list(a.state.ships), d, 'd', **{'stellar_attackers' if attacks else 'stellar_defenders': [unit_]})
        return report, fleet, unit_

    def test_the_report_counts_shots_and_says_how_many_more_each_one_hit(self):
        for attacks, side, target in ((True, 'attacker', 'defender'), (False, 'defender', 'attacker')):
            with self.subTest(attacks=attacks):
                report, fleet, unit_ = self.fight(attacks)
                lost = report[f'{target}_losses']
                self.assertGreater(len(lost), 100)
                self.assertEqual(len(fleet.state.ships), 120 - len(lost))
                shots = [r['targeting'][side]['shots'] for r in report['rounds']]
                self.assertEqual([len(s) for s in shots], [r[target]['shots'] for r in report['rounds']])
                self.assertEqual({len(s) for s in shots}, {1})
                self.assertEqual(unit_['energy'], 10_000 - 600 * len(report['rounds']))
                self.assertEqual(sum(r[target]['losses'].get('scout_hull', 0) for r in report['rounds']), len(lost))
                hull = sum(u['hp'] for u in report[f'{target[:-2]}ing_fleet_before']) - sum(u['hp'] for u in report[f'{target[:-2]}ing_fleet_after'])
                self.assertAlmostEqual(sum(r[target]['hull_damage'] for r in report['rounds']), hull, places=3)
                hits = sum(1 + s[0].get('also_hit', 0) for s in shots)
                self.assertTrue(len(lost) <= hits <= len(lost) + len(shots))

    def test_the_rule_of_before_ends_each_shot_at_its_first_target(self):
        with patch.object(combat, 'STELLAR_SHOT_PASSES', ()):
            report, *_ = self.fight(True)
        self.assertEqual(len(report['defender_losses']), 6)
        self.assertNotIn('also_hit', str(report))


if __name__ == '__main__':
    unittest.main()
