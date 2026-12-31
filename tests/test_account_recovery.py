"""A lost account comes back: the recovery code, a new code, and the reset by the administrator, on PostgreSQL."""
import io
import logging
import os
import re
import statistics
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor, wait
from contextlib import redirect_stderr, redirect_stdout
from time import monotonic, perf_counter
from unittest.mock import patch
from uuid import UUID

from alembic import command
from alembic.config import Config
from sqlalchemy import event, func, select, text
from sqlalchemy.orm import Session

from starz import admin
from starz.db import models as m
from starz.db.store import epoch
from starz.persistent import routes, security
from test_empire_lifecycle import DAY, PASSWORD, Access

NEW = 'another-good-password'
REFUSED = {'detail': 'Nome ou código de recuperação inválido.'}


@unittest.skipUnless(os.getenv('PERSISTENT_TEST_DATABASE_URL'), 'isolated PostgreSQL required')
class Accounts(Access):
    def setUp(self):
        super().setUp()
        # The server processes of the connections that this test has in use. Other modules may work on the same database.
        self.processes = set()
        event.listen(self.db, 'checkout', lambda connection, *_: self.processes.add(connection.info.backend_pid))
        event.listen(self.db, 'checkin', lambda connection, *_: self.processes.discard(connection.info.backend_pid))

    def register(self, name='someone'):
        visitor, account = self.enter(name, 'register')
        return visitor, account, account['recovery_code']

    def recover(self, code, name='someone', password=NEW, visitor=None):
        return (visitor or self.visitor()).post('/api/auth/recover', json={'username': name, 'password': password, 'code': code})

    def login(self, password, name='someone'):
        return self.visitor().post('/api/auth/login', json={'username': name, 'password': password})

    def row(self, name='someone'):
        return self.one(m.PlayerAccount, m.PlayerAccount.username == name)

    def sessions(self):
        with Session(self.db) as session:
            return session.scalar(select(func.count()).select_from(m.PlayerSession))

    def reset(self, *arguments):
        """The command as the administrator starts it: exit code, output and errors."""
        out, err = io.StringIO(), io.StringIO()
        with patch.object(admin, 'database_engine', return_value=self.db), redirect_stdout(out), redirect_stderr(err):
            code = admin.main(['reset-password', *arguments])
        return code, out.getvalue(), err.getvalue()

    def printed(self, output):
        password, = re.findall(r'someone: (\S+)$', output, re.M)
        return password

    def one_waits_for_another(self):
        """Whether a connection of this test waits for a lock that another connection of this test holds."""
        own = list(self.processes)
        with self.admin.connect() as connection:
            return connection.scalar(text('SELECT count(*) FROM unnest(CAST(:own AS int[])) AS own(pid) '
                                          'WHERE pg_blocking_pids(own.pid) && CAST(:own AS int[])'), {'own': own}) > 0

    def during(self, call, meanwhile, owner=None, name='lock'):
        """Hold ``call`` where it first calls ``owner.name``, start ``meanwhile``, and let ``call`` go on when ``meanwhile``
        has ended or waits for a lock of ``call``. Both results. Without an owner it is the lock of the universe: the
        password or the code has been checked, and nothing is written."""
        owner = owner or self.store
        reached, go, first, plain = threading.Event(), threading.Event(), threading.Lock(), getattr(owner, name)

        def held(*arguments, **options):
            if first.acquire(blocking=False):
                reached.set()
                self.assertTrue(go.wait(60))
            return plain(*arguments, **options)
        with patch.object(owner, name, side_effect=held), ThreadPoolExecutor(2) as pool:
            try:
                one = pool.submit(call)
                self.assertTrue(reached.wait(30), f'the call did not reach {name}')
                other, limit = pool.submit(meanwhile), monotonic() + 30
                while not wait([other], .02).done and not self.one_waits_for_another():
                    self.assertLess(monotonic(), limit, 'the other call neither ended nor waited')
            finally:
                go.set()
            return one.result(30), other.result(30)


# Access has tests of its own, which its module runs.
for name in [name for name in dir(Access) if name.startswith('test_')]:
    setattr(Accounts, name, None)


class Codes(unittest.TestCase):
    def test_a_code_has_128_bits_in_groups_without_characters_that_look_alike(self):
        self.assertEqual(len(set(security.CODE_ALPHABET)), len(security.CODE_ALPHABET))
        self.assertGreaterEqual(len(security.CODE_ALPHABET) ** 28, 2 ** 128)
        self.assertFalse(set(security.CODE_ALPHABET) & set('0O1IL2Z5S8BU'))
        codes = {security.random_code() for _ in range(500)}
        self.assertEqual(len(codes), 500)
        for code in codes:
            self.assertRegex(code, f'^([{security.CODE_ALPHABET}]{{4}}-){{6}}[{security.CODE_ALPHABET}]{{4}}$')
        self.assertEqual(set(''.join(codes)) - {'-'}, set(security.CODE_ALPHABET))


class Recovery(Accounts):
    def test_the_registration_answers_with_the_code_once_and_stores_its_hash(self):
        visitor, account, code = self.register()
        self.assertTrue(account['has_recovery_code'])
        me = visitor.get('/api/auth/me').json()
        self.assertEqual(me, {key: value for key, value in account.items() if key != 'recovery_code'})
        self.assertNotIn('recovery_code', self.login(PASSWORD).json())
        self.assertEqual(self.row().recovery_code_hash, security.code_hash(code))
        stored = repr(self.dump())
        self.assertNotIn(code, stored)
        self.assertNotIn(code.replace('-', ''), stored)

    def test_the_code_sets_the_password_ends_the_sessions_and_gives_a_new_code(self):
        first, account, code = self.register()
        second, _ = self.enter('someone')
        visitor = self.visitor()
        answer = self.recover(code, visitor=visitor)
        self.assertEqual(answer.status_code, 200, answer.text)
        renewed = answer.json()['recovery_code']
        self.assertNotEqual(renewed, code)
        self.assertEqual(answer.json(), {**account, 'recovery_code': renewed})
        self.assertEqual([one.get('/api/universe').status_code for one in (first, second, visitor)], [401, 401, 200])
        self.assertEqual(self.sessions(), 1)
        self.assertEqual([self.login(password).status_code for password in (PASSWORD, NEW)], [401, 200])
        again = self.recover(code)
        self.assertEqual((again.status_code, again.json()), (401, REFUSED))
        self.assertEqual(self.recover(renewed).status_code, 200)

    def test_the_code_is_read_in_any_case_with_or_without_separators(self):
        _, _, code = self.register()
        for typed in (str.lower, lambda c: c.replace('-', ''), lambda c: c.lower().replace('-', ''), lambda c: f' {c.replace("-", " ")} ',
                      lambda c: c.replace('-', '_').swapcase()):
            answer = self.recover(typed(code))
            self.assertEqual(answer.status_code, 200, answer.text)
            code = answer.json()['recovery_code']

    def test_a_refused_password_leaves_the_code_and_no_answer_repeats_what_was_typed(self):
        visitor, _, code = self.register()
        before = self.dump()
        for path, body in (('recover', {'username': 'someone', 'password': 'short-one', 'code': code}),
                           ('recover', {'username': 'someone', 'code': code}),
                           ('recover', {'username': 'someone', 'password': NEW}),
                           ('recover', {'username': 'some one', 'password': NEW, 'code': 'x' * 129}),
                           ('register', {'username': 'other', 'password': 'short-one'}),
                           ('login', {'username': 'someone', 'password': 'short-one'}),
                           ('recovery-code', {'password': 'x' * 129})):
            with self.subTest(path=path, fields=sorted(body)):
                answer = visitor.post('/api/auth/' + path, json=body)
                self.assertEqual(answer.status_code, 422)
                self.assertTrue(answer.json()['detail'][0]['msg'])
                for secret in (code, 'short-one', NEW, 'xxxx'):
                    self.assertNotIn(secret, answer.text)
        self.assertEqual(self.dump(), before)
        self.assertEqual(self.recover(code).status_code, 200)

    def test_a_wrong_name_and_a_wrong_code_get_the_same_answer_in_the_same_time(self):
        self.register()
        self.register('nocode')
        with Session(self.db) as session, session.begin():
            session.scalar(select(m.PlayerAccount).where(m.PlayerAccount.username == 'nocode')).recovery_code_hash = None
        wrong, visitor = security.random_code(), self.visitor()
        cases = {name: [] for name in ('someone', 'nobody', 'nocode')}
        slow = []
        with patch.object(routes, 'password_hash', side_effect=lambda *a: slow.append(a)):
            for _ in range(60):
                for name, times in cases.items():
                    routes.attempts.clear()
                    start = perf_counter()
                    answer = self.recover(wrong, name, visitor=visitor)
                    times.append(perf_counter() - start)
                    self.assertEqual((answer.status_code, answer.json()), (401, REFUSED))
                    self.assertNotIn('set-cookie', answer.headers)
        # The slow hash, about 0.2 s, runs for none of them. What is left differs by less than the noise of a request.
        self.assertEqual(slow, [])
        medians = {name: statistics.median(times) for name, times in cases.items()}
        print('median seconds of a refused recovery:', {name: round(value, 5) for name, value in medians.items()})
        self.assertLess(max(medians.values()) - min(medians.values()), .005)

    def test_the_sixteenth_attempt_in_a_minute_waits_and_login_and_recovery_share_the_count(self):
        visitor, _, code = self.register()
        routes.attempts.clear()
        for number in range(15):
            if number % 3 == 0:
                self.assertEqual(self.recover('wrong').status_code, 401)
            elif number % 3 == 1:
                self.assertEqual(self.login('wrong-password-x').status_code, 401)
            else:
                self.assertEqual(visitor.post('/api/auth/recovery-code', json={'password': 'wrong'}).status_code, 403)
        limited = [self.recover(code), self.login(PASSWORD), visitor.post('/api/auth/recovery-code', json={'password': PASSWORD})]
        self.assertEqual([answer.status_code for answer in limited], [429] * 3)
        routes.attempts.clear()
        self.assertEqual(self.recover(code).status_code, 200)

    def test_two_recoveries_with_one_code_have_one_winner(self):
        _, _, code = self.register()
        together, plain = threading.Barrier(2, timeout=30), security.password_hash

        def both_have_read(password):
            together.wait()
            return plain(password)
        passwords = [NEW + '-1', NEW + '-2']
        with patch.object(routes, 'password_hash', side_effect=both_have_read), ThreadPoolExecutor(2) as pool:
            answers = list(pool.map(lambda password: self.recover(code, password=password), passwords))
        self.assertEqual(sorted(answer.status_code for answer in answers), [200, 401])
        winner = answers[0].status_code != 200
        self.assertEqual(answers[not winner].json(), REFUSED)
        self.assertEqual(self.sessions(), 1)
        self.assertEqual([self.login(password).status_code for password in passwords], [401, 200] if winner else [200, 401])
        self.assertEqual(self.recover(answers[winner].json()['recovery_code']).status_code, 200)

    def test_a_login_with_the_old_password_that_waits_for_a_recovery_opens_no_session(self):
        _, _, code = self.register()
        answer, recovery = self.during(lambda: self.login(PASSWORD), lambda: self.recover(code))
        self.assertEqual(recovery.status_code, 200)
        self.assertEqual((answer.status_code, answer.json()), (401, {'detail': 'Credenciais inválidas.'}))
        self.assertEqual(self.sessions(), 1)

    def test_a_reset_during_a_login_or_a_recovery_wins(self):
        _, _, code = self.register()
        for call in (lambda: self.login(PASSWORD), lambda: self.recover(code)):
            answer, (status, _, _) = self.during(call, lambda: self.reset('someone'))
            self.assertEqual((answer.status_code, status), (401, 0))
            self.assertEqual(self.sessions(), 0)
            self.assertIsNone(self.row().recovery_code_hash)
            with Session(self.db) as session, session.begin():
                account = session.scalar(select(m.PlayerAccount))
                account.password_hash, account.recovery_code_hash = security.password_hash(PASSWORD), security.code_hash(code)

    def test_a_reset_after_the_last_check_of_a_login_ends_the_session_of_that_login(self):
        self.register()
        visitor = self.visitor()
        entered, (status, out, _) = self.during(
            lambda: visitor.post('/api/auth/login', json={'username': 'someone', 'password': PASSWORD}),
            lambda: self.reset('someone'), routes, 'enter')
        self.assertEqual((entered.status_code, status), (200, 0))
        self.assertEqual(visitor.get('/api/universe').status_code, 401, 'a session of the old password outlives the reset')
        self.assertEqual(self.sessions(), 0)
        self.assertEqual([self.login(password).status_code for password in (PASSWORD, self.printed(out))], [401, 200])

    def test_a_reset_after_the_last_check_of_a_recovery_wins(self):
        _, _, code = self.register()
        visitor = self.visitor()
        # The recovery makes the hash of its new code between that check and its first write.
        recovered, (status, out, _) = self.during(lambda: self.recover(code, visitor=visitor), lambda: self.reset('someone'),
                                                  routes, 'code_hash')
        self.assertEqual((recovered.status_code, status), (200, 0))
        self.assertEqual([self.login(password).status_code for password in (self.printed(out), PASSWORD, NEW)], [200, 401, 401],
                         'the printed password is not the only one that works')
        self.assertEqual(visitor.get('/api/universe').status_code, 401)
        self.assertEqual(self.sessions(), 1)  # The login with the printed password.
        self.assertIsNone(self.row().recovery_code_hash)
        self.assertEqual([self.recover(one).status_code for one in (code, recovered.json()['recovery_code'])], [401, 401])

    def test_no_password_is_hashed_while_the_universe_is_locked(self):
        visitor, _, code = self.register()
        plain, held = security.password_hash, []

        def watched(*arguments):
            with self.db.connect() as connection:
                held.append(connection.scalar(text("SELECT count(*) FROM pg_locks JOIN pg_database d ON d.oid = database "
                                                   "WHERE locktype = 'advisory' AND d.datname = current_database()")))
            return plain(*arguments)
        with patch.object(routes, 'password_hash', side_effect=watched), patch.object(security, 'password_hash', side_effect=watched):
            self.assertEqual(visitor.post('/api/auth/recovery-code', json={'password': PASSWORD}).status_code, 200)
            self.login(PASSWORD)
            self.recover(code)
            self.register('other')
        self.assertEqual(held, [0] * len(held))
        self.assertGreaterEqual(len(held), 3)

    def test_an_extinct_empire_comes_back_like_at_the_login(self):
        _, account, code = self.register()
        old, start = UUID(account['empire_id']), self.now[0]
        self.now[0] += 366 * DAY
        visitor = self.visitor()
        answer = self.recover(code, visitor=visitor)
        self.assertEqual(answer.status_code, 200, answer.text)
        self.assertEqual(epoch(self.empire(old).extinct_at), start + 365 * DAY)
        self.assertNotEqual(answer.json()['empire_id'], str(old))
        self.assertEqual(answer.json()['extinction_notice_at'], start + 365 * DAY)
        self.assertEqual(visitor.get('/api/universe').status_code, 200)
        self.assertEqual(self.login(NEW).json()['empire_id'], answer.json()['empire_id'])


class NewCode(Accounts):
    def test_a_new_code_needs_the_session_and_the_password_and_ends_the_old_one(self):
        visitor, _, code = self.register()
        self.assertEqual(self.visitor().post('/api/auth/recovery-code', json={'password': PASSWORD}).status_code, 401)
        wrong = visitor.post('/api/auth/recovery-code', json={'password': NEW})
        self.assertEqual((wrong.status_code, wrong.json()), (403, {'detail': 'Senha incorreta.'}))
        self.assertEqual(self.row().recovery_code_hash, security.code_hash(code))
        answer = visitor.post('/api/auth/recovery-code', json={'password': PASSWORD})
        self.assertEqual((answer.status_code, list(answer.json())), (200, ['recovery_code']))
        self.assertEqual(visitor.get('/api/universe').status_code, 200)
        self.assertEqual(self.recover(code).status_code, 401)
        self.assertEqual(self.recover(answer.json()['recovery_code']).status_code, 200)

    def test_a_recovery_that_comes_between_leaves_no_code_to_the_old_password(self):
        visitor, _, code = self.register()
        plain, renewed = routes.verify_password, []

        def overtaken(*arguments):
            result = plain(*arguments)
            renewed.append(self.recover(code).json()['recovery_code'])
            return result
        with patch.object(routes, 'verify_password', side_effect=overtaken):
            answer = visitor.post('/api/auth/recovery-code', json={'password': PASSWORD})
        self.assertEqual(answer.status_code, 403)
        self.assertEqual(self.row().recovery_code_hash, security.code_hash(renewed[0]))

    def test_the_migration_goes_back_and_forth_with_accounts_which_then_ask_for_a_code(self):
        _, _, code = self.register()
        self.player('older')
        config = Config('alembic.ini')
        before = self.row()
        for call, revision in ((command.downgrade, 'd10000000001'), (command.upgrade, 'head')):
            with self.db.begin() as connection:
                config.attributes['connection'] = connection
                call(config, revision)
                columns = connection.scalar(text("SELECT count(*) FROM information_schema.columns WHERE table_schema = current_schema() "
                                                 "AND table_name = 'player_account' AND column_name = 'recovery_code_hash'"))
                self.assertEqual(columns, revision == 'head')
        after = self.row()
        self.assertEqual((after.id, after.password_hash, after.empire_id), (before.id, before.password_hash, before.empire_id))
        self.assertEqual(self.recover(code).status_code, 401)
        for name in ('someone', 'older'):
            visitor, account = self.enter(name)
            self.assertFalse(account['has_recovery_code'])
            self.assertFalse(visitor.get('/api/auth/me').json()['has_recovery_code'])
            answer = visitor.post('/api/auth/recovery-code', json={'password': PASSWORD})
            self.assertTrue(visitor.get('/api/auth/me').json()['has_recovery_code'])
            self.assertEqual(self.recover(answer.json()['recovery_code'], name).status_code, 200)


class Administrator(Accounts):
    def test_the_reset_gives_a_password_once_and_leaves_the_empire_as_it_is(self):
        visitor, account, code = self.register()
        kept = {name: rows for name, rows in self.dump().items() if name not in ('player_account', 'player_session')}
        status, out, err = self.reset('SomeOne')
        self.assertEqual((status, err), (0, ''))
        password = self.printed(out)
        self.assertEqual({name: rows for name, rows in self.dump().items() if name in kept}, kept)
        self.assertEqual(self.sessions(), 0)
        self.assertEqual(visitor.get('/api/universe').status_code, 401)
        self.assertEqual(self.recover(code).status_code, 401)
        self.assertEqual(self.login(PASSWORD).status_code, 401)
        visitor = self.visitor()
        entered = visitor.post('/api/auth/login', json={'username': 'someone', 'password': password})
        self.assertEqual(entered.json(), {**{key: value for key, value in account.items() if key != 'recovery_code'}, 'has_recovery_code': False})
        self.assertNotIn(password, repr(self.dump()))
        # The way to a password of one's own: a new code, and the recovery with it.
        fresh = visitor.post('/api/auth/recovery-code', json={'password': password}).json()['recovery_code']
        self.assertEqual(self.recover(fresh).status_code, 200)
        self.assertEqual([self.login(one).status_code for one in (password, NEW)], [401, 200])

    def test_a_code_asked_for_during_a_reset_does_not_survive_it(self):
        self.register()
        # The first reset leaves an account without a code, so the second one has no code to take away.
        first = self.printed(self.reset('someone')[1])
        visitor = self.visitor()
        self.assertEqual(visitor.post('/api/auth/login', json={'username': 'someone', 'password': first}).status_code, 200)
        # The reset builds its DELETE of the sessions between the read of the account and the first write.
        (status, out, _), asked = self.during(lambda: self.reset('someone'),
                                              lambda: visitor.post('/api/auth/recovery-code', json={'password': first}), admin, 'delete')
        self.assertEqual(status, 0)
        self.assertIsNone(self.row().recovery_code_hash, 'a code outlives the reset')
        self.assertEqual((asked.status_code, asked.json()), (403, {'detail': 'Senha incorreta.'}))
        self.assertEqual(self.sessions(), 0)
        self.assertEqual([self.login(password).status_code for password in (first, self.printed(out))], [401, 200])

    def test_an_unknown_user_changes_nothing(self):
        self.register()
        before = self.dump()
        self.assertEqual(self.reset('nobody'), (1, '', 'Conta não encontrada: nobody\n'))
        self.assertEqual(self.dump(), before)


class Silence(Accounts):
    def test_no_password_code_or_hash_goes_to_a_log(self):
        written = io.StringIO()
        handler, root = logging.StreamHandler(written), logging.getLogger()
        level = root.level
        root.addHandler(handler)
        root.setLevel(logging.DEBUG)
        self.addCleanup(root.setLevel, level)
        self.addCleanup(root.removeHandler, handler)
        visitor, _, code = self.register()
        self.recover('wrong-code-here')
        self.recover(code, password='short-one')
        fresh = visitor.post('/api/auth/recovery-code', json={'password': PASSWORD}).json()['recovery_code']
        renewed = self.recover(fresh).json()['recovery_code']
        row = self.row()
        password = self.reset('someone')[1].split()[4]
        text = written.getvalue()
        self.assertIn('/api/auth/recover', text)
        for secret in (PASSWORD, NEW, 'short-one', 'wrong-code-here', code, fresh, renewed, password, row.password_hash, row.recovery_code_hash):
            self.assertNotIn(secret, text)


# This module tests the classes above, not the ones that it borrows.
del Access, Accounts


if __name__ == '__main__':
    unittest.main()
