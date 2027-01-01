"""Plays one match against a server that is already up and writes its record. run.sh starts both.

Usage: python match.py HOST [--until stargrave|tier3] [--minutes 75] [--out DIR]
``stargrave`` ends with the peace after the fight of the Stargrave, or after the wait for that fight ran out. ``tier3`` ends when the accounts
have tier III and the first colony has a processor. Exit code 3: the battle reports do not have the Stargrave as attacker and as defender, or the
limit of minutes passed before the end of ``tier3``.
"""
import argparse
import json
import sys
import threading
import time
import traceback
from pathlib import Path

from plans import GUARD, PREY, RAIDER, STAR, Casual, Fleets, Guard, Straight
from record import report
from war import fought


def live(account, stop, errors):
    while not stop.is_set():
        began = time.time()
        try:
            account.step()
        except Exception as exc:  # A broken bot must not end the match of the others; the record counts it.
            errors.append(f'{account.name}: {exc!r}')
            traceback.print_exc()
            time.sleep(1)
        # Sleeping until the next event keeps the server free: every request takes the lock of the whole universe.
        # The first visit of whoever comes a few times a day is a long one: it lasts until the base is built.
        pause = began + account.pause / account.home.speed if account.pause and 'Base construída' in account.marks else account.next
        if isinstance(account, Fleets):  # It gives many orders: a third of the time it leaves the queue to the others.
            pause = max(pause, 1.5 * time.time() - .5 * began)
        stop.wait(max(.05, pause - time.time()))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('host')
    parser.add_argument('--until', choices=('stargrave', 'tier3'), default='stargrave')
    parser.add_argument('--minutes', type=float, default=75)
    parser.add_argument('--out', type=Path, default=Path('/out'))
    args = parser.parse_args()
    began, stop, errors = time.time(), threading.Event(), []
    with open(args.out / f'{args.host}.jsonl', 'w', buffering=1) as log:
        accounts = [plan(args.host, name, log) for plan, name in ((Straight, STAR), (Fleets, RAIDER), (Casual, PREY), (Guard, GUARD))]
        threads = [threading.Thread(target=live, args=(a, stop, errors), daemon=True) for a in accounts]
        for thread in threads:
            thread.start()
        ended = False
        while not ended and time.time() - began < args.minutes * 60:
            time.sleep(1)
            if args.until == 'stargrave':
                ended = accounts[0].done
            else:
                ended = all('Tier 3' in a.marks for a in accounts) and 'Colônia 1: processador' in accounts[1].marks
        stop.set()
        for thread in threads:
            thread.join(120)
        for account in accounts:
            account.news()  # What the last battles left.
    text, data = report(accounts, time.time() - began, errors)
    (args.out / f'{args.host}.json').write_text(json.dumps(data, ensure_ascii=False, indent=1))
    (args.out / f'{args.host}.md').write_text(text)
    print(text, flush=True)
    if not (fought(accounts) if args.until == 'stargrave' else ended):
        print('Os relatórios de batalha não têm a Stargrave atacando e sendo atacada.' if args.until == 'stargrave' else
              f'O limite de {args.minutes:g} min passou antes de as contas chegarem ao fim.', file=sys.stderr)
        sys.exit(3)


if __name__ == '__main__':
    main()
