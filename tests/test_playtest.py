"""The parts of the playtest bot that decide its record: what it needs, what it waits for, what does not add up."""
import os
import random
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / 'scripts/playtest'), str(ROOT / 'scripts/balance')]
import match  # noqa: E402
from bot import Account, needed, slowest, unexplained  # noqa: E402
from plans import SPYINGS, Guard, Straight  # noqa: E402
from record import war  # noqa: E402
from simulate import STARGRAVE, needed_levels, new_engine  # noqa: E402
from starz.data import Catalog  # noqa: E402
from starz.progression import research_quote  # noqa: E402
from war import War, unfought  # noqa: E402


class PlaytestTest(unittest.TestCase):
    def test_needs_the_same_science_as_the_simulator(self):
        catalog = Catalog.load(ROOT / 'game_data', ROOT / 'persistent_data')
        shown = {kind: [item.model_dump() for item in catalog.items[kind].values()] for kind in ('technologies', 'districts')}
        levels, infra, _ = needed(shown, [STARGRAVE])
        expected_levels, expected_infra, _ = needed_levels(catalog, STARGRAVE)
        self.assertEqual((levels, infra), (expected_levels, expected_infra))

    def test_rank_is_the_first_group_that_asks(self):
        catalog = Catalog.load(ROOT / 'game_data', ROOT / 'persistent_data')
        shown = {kind: [item.model_dump() for item in catalog.items[kind].values()] for kind in ('technologies', 'districts')}
        _, _, rank = needed(shown, [['civil_tier_2'], [('construction_engineering', 3), 'storage']])
        self.assertEqual((rank['construction_engineering'], rank['storage']), (0, 1))

    def test_prices_research_like_the_server(self):
        catalog, chance, open_ones = Catalog.load(ROOT / 'game_data', ROOT / 'persistent_data'), random.Random(1), 0
        for _ in range(30):
            engine = new_engine(catalog)
            engine.state.universe['levels'] = {k: chance.randint(1, 1 if t.kind == 'breakthrough' else 5)
                                               for k, t in catalog.items['technologies'].items() if chance.random() < .7}
            engine.state.districts = {k: chance.randint(0, 8) for k in catalog.items['districts']}
            shown = {'empire_levels': engine.state.universe['levels'], 'science': engine.science()}
            bot = SimpleNamespace(techs={k: t.model_dump() for k, t in catalog.items['technologies'].items()},
                                  level=lambda k: shown['empire_levels'].get(k, 0),
                                  home=SimpleNamespace(state=shown, levels=engine.state.districts))
            for key, tech in bot.techs.items():
                if tech['kind'] == 'breakthrough' and bot.level(key):
                    continue  # The bot never asks for a finished project.
                ours, theirs = Account.quote(bot, key), research_quote(catalog, engine.state, key)
                self.assertEqual(ours, {'cost': theirs['cost'], 'work': theirs['work'], 'open': not theirs['requirements']}, key)
                open_ones += ours['open']
        self.assertGreater(open_ones, 100)

    def test_waits_for_the_resource_that_takes_longest(self):
        stocks, rates = {'a': 5, 'b': 0}, {'a': 1, 'b': 10}
        self.assertIsNone(slowest({'a': 5}, stocks, rates))
        self.assertEqual(slowest({'a': 9, 'b': 20}, stocks, rates), 'a')
        self.assertEqual(slowest({'a': 99, 'c': 1}, stocks, rates), 'c')

    def test_finds_only_what_nothing_explains(self):
        reading = lambda at, ore: {'at': at, 'stocks': {'ore': ore}, 'made': {'ore': 2}, 'used': {'ore': 1}}
        # Production, a payment and a delivery that was announced.
        self.assertEqual(unexplained(reading(0, 100), reading(10, 120), {}, {})[0], {})
        self.assertEqual(unexplained(reading(0, 100), reading(10, 20), {'ore': 90}, {})[0], {})
        self.assertEqual(unexplained(reading(0, 100), reading(10, 170), {}, {'ore': 60}), ({}, {'ore': 10}))
        # Appears and vanishes.
        self.assertEqual(unexplained(reading(0, 100), reading(10, 170), {}, {})[0], {'ore': 50})
        self.assertEqual(unexplained(reading(0, 100), reading(10, 40), {}, {})[0], {'ore': -50})


class Soldier(War):
    """The part of an account that reads the reports, with an answer of the server that the test wrote."""
    day = staticmethod(lambda at: at)

    def __init__(self, name, battles):
        self.name = self.empire = name
        self.battles, self.war, self.raids, self.oddities = {}, [], [], []
        self.catalog = {'ships': [], 'defenses': [{'id': 'strategic_missile', 'name': 'Míssil', 'cost': {'refined_alloy': 1050, 'components': 350}},
                                                  {'id': 'point_defense', 'name': 'Canhão', 'cost': {'refined_alloy': 630, 'components': 210}}]}
        self.guns = {d['id']: d for d in self.catalog['defenses']}
        self.home = SimpleNamespace(credit={})
        self.universe = {'battles': battles, 'reports': []}

    def look(self):
        return self.universe

    def odd(self, text):
        self.oddities.append(text)


class WarTest(unittest.TestCase):
    RAID = {'at': 5, 'kind': 'fleet', 'planet_id': 'p', 'planet_name': 'P', 'attacker': 'a', 'defender': 'b', 'outcome': 'attacker', 'loot': {'ore': 50}}
    SALVO = {'at': 7, 'kind': 'missile', 'planet_id': 'p', 'planet_name': 'P', 'attacker': 'a', 'defender': 'b', 'outcome': 'resolved', 'loot': {}, 'incoming': 2,
             'intercepted': 0, 'defenses_before': [{'type': 'point_defense'}] * 3, 'defenses_after': [{'type': 'point_defense'}] * 2}

    def test_loot_is_credit_for_one_side_and_a_loss_for_the_other(self):
        attacker, defender = Soldier('a', [self.RAID]), Soldier('b', [self.RAID])
        for soldier in (attacker, attacker, defender):
            soldier.news()
        self.assertEqual((attacker.home.credit, attacker.raids), ({'ore': 50}, []))
        self.assertEqual(defender.home.credit, {})
        self.assertEqual([dict(defender.looted(*where)) for where in (('p', 4, 5), ('p', 5, 6), ('q', 4, 5))], [{'ore': 50}, {}, {}])

    def test_a_battle_is_one_line_and_a_missing_or_doubled_report_is_odd(self):
        attacker, defender = Soldier('a', [self.SALVO, self.RAID]), Soldier('b', [self.SALVO, self.SALVO])
        attacker.news(), defender.news()
        lines = war([attacker, defender]).splitlines()[2:]
        self.assertEqual(len(lines), 2)
        self.assertIn('| 2800 / 840 |', lines[1])  # Two missiles; one structure of three is gone.
        self.assertEqual(attacker.oddities, [])
        self.assertEqual([text.split(':')[0] for text in defender.oddities], ['relatório repetido', 'relatório que não chegou'])


class Player(Soldier):
    """An account of a whole match without a server: it has only its war."""
    pause = next = 0
    day = staticmethod(lambda at=None: at or 0)
    players, brings = {}, ()  # The accounts of this match; the strikes that the server answers with a battle.

    def __init__(self, _host, name, _log):
        super().__init__(name, [])
        self.players[name] = self
        self.marks, self.notes, self.api, self.done, self.story = {}, [], SimpleNamespace(calls=[]), False, self.campaign()

    def campaign(self):
        yield from ()

    def step(self):
        next(self.story, None)

    def capital(self, name):
        return {'id': name, 'x': 0, 'y': 0}

    def accept(self, path, side, defender):
        """The server accepts a strike; the report of its battle comes only from a server that works."""
        now = time.time()
        self.api.calls.append({'at': now, 'path': path, 'status': 200})
        if side in self.brings:
            unit = [{'id': 'unit', 'hp': 9, 'shield': 0}]
            battle = {'at': now, 'kind': 'fleet', 'planet_id': defender, 'attacker': self.name, 'defender': defender, 'outcome': 'draw', 'loot': {}, 'combat_config': {},
                      f'{side}_stellar_before': unit, f'{side}_stellar_after': unit, 'rounds': [{'defender': {}}]}
            for name in (self.name, defender):
                self.players[name].universe['battles'].insert(0, battle)
        return {'departure_at': now, 'arrival_at': now, 'energy_cost': 0, 'order_id': None}


class StarPlayer(Player, Straight):
    def campaign(self):
        self.unit = {'id': 'unit', 'state': 'operational', 'payload': {'energy': 10000, 'hp': 9, 'shield': 0, 'subsystems': {}}}
        self.home.order = lambda path, body: self.accept(path, 'attacker', 'guarda')
        yield from self.assault('guarda', 1)
        yield from self.wait(lambda: self.players['guarda'].war)
        self.done = True


class GuardPlayer(Player, Guard):
    def campaign(self):
        self.universe['intelligence'] = []
        self.star_battle = lambda: {'attacker_star': [{'id': 'unit'}]}
        self.owned, self.level, self.wake = lambda hull: 1, lambda key: 0, lambda seconds: None
        self.warships, self.locate = lambda: [{'id': 'ship'}], lambda unit: self.capital('direta')
        self.send = lambda *args, **more: self.accept('/api/universe/mission', 'defender', 'direta')
        yield from self.hunt()


class HuntTest(unittest.TestCase):
    """The guard against a server that shows the Stargrave only from a certain espionage on."""

    def hunt(self, shown_at, attacks=3):
        """What the guard sent: the missions with their aim, and the lines of its record."""
        sent = []
        with patch.multiple(Player, players={}, brings=()):
            guard = GuardPlayer('host', 'guarda', None)
            spies = lambda: sum(mission == 'ESPIONAGE' for mission, _ in sent)

            def send(mission, _ships, _target, **more):
                sent.append((mission, more.get('target_subsystem')))
                if mission == 'ESPIONAGE' and spies() >= shown_at:
                    guard.universe['intelligence'] = [{'status': 'CURRENT', 'stellar_units': {'value': {'unit': {}}}}]
                return guard.accept('/api/universe/mission', 'defender', 'direta')
            next(guard.story)  # Its campaign sets the answers below, and sends its first strike.
            guard.war.clear()
            guard.level, guard.docked, guard.send = lambda key: 1, lambda hull, drive=None: [{'id': 'spy'}], send
            guard.universe['intelligence'] = []
            story, end = guard.hunt(), time.time() + 20
            with patch('plans.time.time', lambda clock=iter(range(10 ** 9)): next(clock)):  # No pause is real.
                while sum(mission == 'ATTACK' for mission, _ in sent) < attacks:
                    next(story)
            self.assertLess(time.time(), end)
        return sent, [order['what'] for order in guard.war]

    def test_spies_again_until_the_stargrave_is_seen_and_then_aims(self):
        sent, told = self.hunt(shown_at=3, attacks=1)
        self.assertEqual(sent, [('ESPIONAGE', None)] * 3 + [('ATTACK', 'weapons')])
        self.assertEqual(told[-1], 'ataque à Stargrave (mira: weapons)')

    def test_stops_spying_at_the_limit_and_says_that_it_did_not_aim(self):
        sent, told = self.hunt(shown_at=99)
        self.assertEqual(sent, [('ESPIONAGE', None)] * SPYINGS + [('ATTACK', None)] * 3)
        self.assertEqual(told[-3:], ['ataque à Stargrave (sem mira)'] * 3)


class MatchTest(unittest.TestCase):
    """The end of a whole match: every strike is accepted, and only some bring a battle."""

    def play(self, *brings):
        """The exit code and the accounts."""
        failures = []
        with (tempfile.TemporaryDirectory() as out, patch.multiple(Player, players={}, brings=brings), patch.object(match, 'report', lambda _a, _s, errors: (failures.extend(errors) or '', {})),
              patch.multiple(match, Straight=StarPlayer, Fleets=Player, Casual=Player, Guard=GuardPlayer),
              patch.object(sys, 'argv', ['match.py', 'host', '--minutes', '.2', '--out', out]), open(os.devnull, 'w') as null,
              patch.object(sys, 'stdout', null), patch.object(sys, 'stderr', null)):
            code = 0
            try:
                match.main()
            except SystemExit as end:
                code = end.code
            self.assertEqual(failures, [])
            return code, dict(Player.players)

    def test_only_battle_reports_say_that_the_stargrave_fought(self):
        names = {'attacker': 'Stargrave ataca', 'defender': 'Stargrave é atacada'}
        for brings, expected in (((), 3), (('attacker',), 3), (('defender',), 3), (('attacker', 'defender'), 0)):
            with self.subTest(brings=brings):
                code, players = self.play(*brings)
                self.assertTrue(players['direta'].war and players['guarda'].war)  # Both strikes were accepted.
                self.assertEqual(code, expected)
                self.assertEqual({m for p in players.values() for m in p.marks}, {names[side] for side in brings})
                for side, name in (('attacker', 'direta'), ('defender', 'guarda')):
                    self.assertEqual(bool([*unfought(players[name])]), side not in brings)


# Keeps each container, network and image as a file with its labels, and answers what run.sh asks about them.
FAKE_DOCKER = r"""#!/bin/sh
cd "$FAKE_STATE"
command=$1; shift
case $command in network|image) kind=$command; command=$1; shift;; build) kind=image;; *) kind=container;; esac
labels='' name='' filter='' last=''
for word; do
    case $last in --label) labels=$word;; --name|-t) name=$word;; --filter) filter=$word;; esac
    last=$word
done
case $command in
    run|create|build) # The daemon goes on when the command that asked it is killed.
        { /bin/sleep "$FAKE_CREATE"; echo "$labels" >"$kind.${name:-$last}"; } & wait;;
    ps|ls) case $filter in
        label=*) grep -lxF "${filter#label=}" "$kind".*;;
        name=*) ls | sed "s/^$kind[.]//" | grep "${filter#name=}";;
        esac | sed "s/^$kind[.]//";;
    rm) "$FAKE_PYTHON" -c "$FAKE_REMOVE" || exit 130
        for word; do case $word in -*) ;; *) rm "$kind.$word";; esac; done;;
    exec) [ "$FAKE_SERVER" = healthy ];;
    inspect) [ "$FAKE_SERVER" = dead ] && echo false || echo true;;
    logs) echo "last words of $last";;
    start) /bin/sleep "$FAKE_MATCH"; exit "$FAKE_EXIT";;
esac
"""
# Like the real docker, it listens to Ctrl+C even when its parent ignores it.
FAKE_REMOVE = 'import os, signal, time; signal.signal(signal.SIGINT, signal.SIG_DFL); time.sleep(float(os.environ["FAKE_REMOVE_SECONDS"]))'
OTHERS = {'container.starz-play1-match', 'container.starz-other-db', 'network.starz-play1-net', 'image.starz-play1-app'}


class RunTest(unittest.TestCase):
    """run.sh with a false docker beside the objects of other runs."""

    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.folder)
        for name in ('bin', 'state', 'out'):
            (self.folder / name).mkdir()
        (self.folder / 'bin/docker').write_text(FAKE_DOCKER)
        (self.folder / 'bin/docker').chmod(0o755)
        (self.folder / 'bin/sleep').write_text('#!/bin/sh\nexec /bin/sleep .1\n')  # The pauses of run.sh, shorter.
        (self.folder / 'bin/sleep').chmod(0o755)
        for name in OTHERS:
            (self.folder / 'state' / name).write_text('starz-playtest=another\n')

    def start(self, prefix='starz-play1', server='healthy', match=0, code=0, create=0, remove=0):
        env = {**os.environ, 'PATH': f'{self.folder / "bin"}:{os.environ["PATH"]}', 'PREFIX': prefix, 'OUT': str(self.folder / 'out'), 'WAIT': '1',
               'FAKE_STATE': str(self.folder / 'state'), 'FAKE_SERVER': server, 'FAKE_MATCH': str(match), 'FAKE_EXIT': str(code),
               'FAKE_CREATE': str(create), 'FAKE_PYTHON': sys.executable, 'FAKE_REMOVE': FAKE_REMOVE, 'FAKE_REMOVE_SECONDS': str(remove)}
        process = subprocess.Popen(['sh', str(ROOT / 'scripts/playtest/run.sh')], env=env, text=True, start_new_session=True,
                                   stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        self.addCleanup(self.stop, process)
        return process

    @staticmethod
    def stop(process):
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        process.communicate()

    def finish(self, process):
        """Its output, when it ends in time; what it made is gone and what others made is there."""
        output = process.communicate(timeout=8)[0]
        self.assertEqual({p.name for p in (self.folder / 'state').iterdir()}, OTHERS, output)
        return output

    def test_removes_only_what_the_run_made(self):
        for prefix in ('starz-play1', 'starz'):
            with self.subTest(prefix=prefix):
                process = self.start(prefix)
                output = self.finish(process)
                self.assertEqual(process.returncode, 0, output)

    def test_two_runs_with_one_prefix_do_not_touch_each_other(self):
        first, second = self.start(match=1), self.start(match=1)
        outputs = [first.communicate(timeout=8)[0], self.finish(second)]
        self.assertEqual((first.returncode, second.returncode), (0, 0), outputs)
        self.assertEqual(len(list((self.folder / 'out').glob('*-match-server.log'))), 2)

    def test_stops_when_a_container_died(self):
        process = self.start(server='dead')
        output = self.finish(process)
        self.assertEqual(process.returncode, 1, output)
        self.assertIn('parou', output)
        self.assertIn('last words of starz-play1-', output)

    def test_stops_when_a_container_does_not_answer(self):
        process = self.start(server='silent')
        output = self.finish(process)
        self.assertEqual(process.returncode, 1, output)
        self.assertIn('não respondeu em 1 s', output)
        self.assertIn('last words of starz-play1-', output)

    def test_keeps_the_exit_code_of_the_bot_and_the_log_of_the_server(self):
        process = self.start(code=3)
        output = self.finish(process)
        self.assertEqual(process.returncode, 3, output)
        self.assertEqual(len(list((self.folder / 'out').glob('*-match-server.log'))), 1)

    def test_a_signal_to_the_script_alone_ends_it(self):
        process = self.start(match=30)
        time.sleep(1.5)
        process.send_signal(signal.SIGTERM)
        self.assertEqual(process.wait(4), 143)
        self.assertEqual({p.name for p in (self.folder / 'state').iterdir()}, OTHERS)

    def test_a_signal_while_a_container_is_created_leaves_nothing(self):
        process = self.start(match=30, create=1)
        state = self.folder / 'state'
        while not any(p.name.startswith('network.') and p.name not in OTHERS for p in state.iterdir()):
            time.sleep(.05)
        time.sleep(.4)  # Docker is creating the container of the database.
        process.send_signal(signal.SIGTERM)
        self.assertEqual(process.wait(8), 143)
        time.sleep(1.2)
        self.finish(process)

    def test_a_second_interruption_does_not_stop_the_cleaning(self):
        process = self.start(match=4, remove=1)  # The bot of the false docker keeps the output open until it ends.
        while not list((self.folder / 'state').glob('*-match-bot')):
            time.sleep(.05)
        os.killpg(process.pid, signal.SIGINT)
        time.sleep(.6)
        os.killpg(process.pid, signal.SIGINT)
        self.finish(process)
        self.assertEqual(process.returncode, 130)


if __name__ == '__main__':
    unittest.main()
