"""The record of a match, as Markdown tables and as data."""
import json
from collections import Counter
from statistics import median

from war import unfought, value

LABELS = {'dando ordens': 'dando ordens (sem a leitura do planeta natal)', 'ordens em curso': 'nada a pedir: pesquisas e obras em curso', 'refined_alloy': 'esperou Liga refinada',
          'components': 'esperou Componentes', 'volatiles': 'esperou Voláteis', 'raw_ore': 'esperou Minério',
          'ion_fuel': 'esperou combustível iônico', 'fusion_fuel': 'esperou combustível de fusão'}


def high(values, share=.9):
    return sorted(values)[int(len(values) * share)] if values else 0


def table(head, rows):
    return '\n'.join(['| ' + ' | '.join(head) + ' |', '|' + '---|' * len(head), *('| ' + ' | '.join(map(str, r)) + ' |' for r in rows)])


def named(catalog, units):
    names = {i['id']: i['name'] for i in (*catalog['ships'], *catalog['defenses'])}
    return ', '.join(f'{n} {names[k]}' for k, n in sorted(units.items())) or '—'


def war(accounts):
    """The battles, once each although both sides have a report, and what only one side received."""
    names, catalog, seen, first = {a.empire: a.name for a in accounts}, accounts[0].catalog, {}, accounts[0]
    for a in accounts:
        for key, battle in a.battles.items():
            seen.setdefault(key, (battle, []))[1].append(a.name)
    rows = []
    for key, (b, readers) in sorted(seen.items()):
        for name in {names[b['attacker']], names[b['defender']]} - {*readers}:
            next(a for a in accounts if a.name == name).odd(f'relatório que não chegou: {key}')
        what = {'fleet': 'batalha', 'missile': f'{b.get("incoming")} mísseis, {b.get("intercepted")} interceptados', 'stellar_bombardment': 'bombardeio'}[b['kind']]
        aim = (b.get('combat_config') or {}).get('target_subsystem')
        what += f', mira: {aim}' if aim else ''
        ship = lambda side: (f'Stargrave {b[side + "_star"][0]["hp"]:.0f}/{b[side + "_star"][0]["shield"]:.0f} → {b[side + "_star"][1]["hp"]:.0f}/{b[side + "_star"][1]["shield"]:.0f}; '
                             if b[side + '_star'][0] else '')
        lost = lambda side: f'{value(b[side + "_lost"]):.0f}'
        rows.append([f'{first.day(b["at"]):.2f}', f'{names[b["attacker"]]} → {names[b["defender"]]} ({b.get("planet_name", "")})', f'{what}, {b["rounds"]} rodadas' if b['rounds'] else what,
                     ship('attacker') + named(catalog, b['attacker_ships']), ship('defender') + named(catalog, b['defender_ships']) + ' / ' + named(catalog, b['defenses']),
                     {'attacker': 'vence quem ataca', 'defender': 'vence quem defende', 'draw': 'sem vencedor', 'resolved': '—'}[b['outcome']],
                     f'{lost("attacker")} / {lost("defender")}', f'{sum(b["loot"].values()):.0f}',
                     f'níveis {b["infrastructure_losses"]}' if b.get('infrastructure_losses') else f'subsistema {b["subsystem_damage"]:.0f}' if b['subsystem_damage'] else ''])
    return table(['Dia', 'Quem', 'O quê', 'Ataca com', 'Defende com', 'Resultado', 'Perdas (Liga + Componentes + Voláteis)', 'Saque', 'Dano'], rows) if rows else ''


def report(accounts, seconds, errors):
    speed = accounts[0].home.speed
    calls = [c for a in accounts for c in a.api.calls]
    posts = [c for c in calls if c['method'] == 'POST' and 'auth' not in c['path']]
    refused = [c for c in posts if c['status'] != 200]
    data = {'speed': speed, 'seconds': round(seconds), 'errors': errors, 'accounts': {}}
    parts = [f'## Partida a {speed:g}×: {seconds / 60:.1f} min reais, {max(a.day() for a in accounts):.1f} dias do ritmo projetado']
    names = [a.name for a in accounts]
    order = sorted({m for a in accounts for m in a.marks}, key=lambda m: min(a.marks[m] for a in accounts if m in a.marks))
    hidden = [m for m in order if '_tier_' in m]
    parts.append(table(['Marco (dia)', *names], [[m, *(f'{a.marks[m]:.2f}' if m in a.marks else '—' for a in accounts)] for m in order if m not in hidden]))
    reasons = sorted({r for a in accounts for r in a.waits}, key=lambda r: -sum(a.waits.get(r, 0) for a in accounts))
    total = {a.name: sum(a.waits.values()) or 1 for a in accounts}
    parts.append(table(['O que segurava a próxima ordem (horas do ritmo; % do jogo)', *names],
                       [[LABELS.get(r, r), *(f'{a.waits.get(r, 0):.1f} ({100 * a.waits.get(r, 0) / total[a.name]:.0f}%)' for a in accounts)] for r in reasons]))
    parts.append(table(['Frota parada por combustível (h)', *names], [[LABELS[f], *(f'{a.fuel_idle.get(f, 0):.1f}' for a in accounts)] for f in ('ion_fuel', 'fusion_fuel')]))
    rows = []
    for a in accounts:
        ms = [c['ms'] for c in a.api.calls]
        rows.append([a.name, len(ms), sum(c['method'] == 'POST' and c['status'] == 200 for c in a.api.calls), f'{median(ms):.0f} / {high(ms)}',
                     f'{median(a.lags) if a.lags else 0:.0f} / {high(a.lags):.0f}'])
    parts.append(table(['Conta', 'Requisições', 'Ordens aceitas', 'Resposta em ms: mediana / p90', 'Atraso para ver o fim de uma ordem, em min do ritmo: mediana / p90'], rows))
    colonies = [c for a in accounts for c in getattr(a, 'colonies', [])]
    if colonies:
        parts.append(table(['Colônia', 'Fundada', 'Liga + Componentes recebidos', 'Viagens de Wayfarer', 'Combustível iônico', 'Níveis no fim'],
                           [[c.number, f'{c.account.day(c.founded):.2f}', f'{c.delivered:.0f}', c.trips, c.fuel, sum(c.levels.values())] for c in colonies]))
    for title, group in (('Recusas que o estado não deixava prever', [c for c in refused if not c['probe']]), ('Tentativas feitas para ver a resposta', [c for c in refused if c['probe']])):
        count = Counter((c['account'], c['path'], c['status'], str(c['detail'])[:160]) for c in group)
        parts.append(f'**{title}: {len(group)}**' + ('\n\n' + table(['Conta', 'Rota', 'Vezes', 'Resposta'], [[k[0], k[1], n, f'{k[2]}: {k[3]}'] for k, n in count.most_common(20)]) if group else ''))
    battles = war(accounts)
    if battles:
        parts.append('**Batalhas, no relatório dos jogadores**\n\n' + battles)
        orders = sorted(((o, a.name) for a in accounts for o in a.war), key=lambda x: x[0]['at'])
        parts.append('**Ordens da guerra**\n\n' + table(['Dia', 'Conta', 'Ordem', 'Rota', 'Resposta'], [[f'{o["day"]:.2f}', name, o['what'], o['path'], f'{o["status"]}: {o["answer"]}'] for o, name in orders]))
    empty = [(o, a.name) for a in accounts for o in unfought(a)]
    parts.append(f'**Ataques aceitos sem relatório de batalha até o fim:** {len(empty)}' + ''.join(f'\n- dia {o["day"]:.2f}, {name}: {o["what"]}' for o, name in empty))
    broken = [c for c in calls if c['status'] == 0 or c['status'] >= 500]
    parts.append(f'**Erros 500 ou sem resposta:** {len(broken)}' + ''.join(f'\n- {c["account"]} {c["method"]} {c["path"]}: {c["status"]} {c["detail"]}' for c in broken[:10]))
    odd = {a.name: {k: (len(v), v[0]) for k, v in a.oddities.items()} for a in accounts}
    parts.append(f'**Números que não fecham:** {sum(n for o in odd.values() for n, _ in o.values())}' +
                 ''.join(f'\n- {name}: {n} × {first[1]} (dia {first[0]:.2f})' for name, o in odd.items() for n, first in o.values()))
    notes = [(name, *n) for name, a in zip(names, accounts) for n in a.notes]
    if notes:
        parts.append('**Notas**' + ''.join(f'\n- dia {day:.2f}, {name}: {text}' for name, day, text in notes))
    parts.append(f'**Falhas do próprio bot:** {len(errors)}' + ''.join(f'\n- {e}' for e in sorted(set(errors))[:10]))
    for a in accounts:
        data['accounts'][a.name] = {'marks': a.marks, 'waits': a.waits, 'fuel_idle': a.fuel_idle, 'lags': [round(x, 1) for x in a.lags],
                                    'levels': a.home.levels, 'technologies': a.home.state['empire_levels'], 'stocks': a.home.stocks,
                                    'oddities': a.oddities, 'notes': a.notes, 'war': a.war, 'battles': a.battles,
                                    'ships': dict(Counter(s['hull_id'] for s in a.home.state['ships'])), 'colonies': [{'trips': c.trips, 'delivered': c.delivered, 'fuel': c.fuel} for c in getattr(a, 'colonies', [])]}
    return '\n\n'.join(parts) + '\n', data


def compare(first, second):
    """The two records side by side, in days of the designed pace."""
    runs = [json.load(open(path)) for path in (first, second)]
    rows = []
    for name in runs[0]['accounts']:
        marks = [r['accounts'][name]['marks'] for r in runs]
        for m in ('Primeira nave', 'Primeiro levantamento', 'Tier 2', 'Colônia 1 fundada', 'Colônia 1: mina', 'Colônia 1: processador', 'Tier 3'):
            if all(m in x for x in marks):
                a, b = marks[0][m], marks[1][m]
                rows.append([name, m, f'{a:.2f}', f'{b:.2f}', f'{b - a:+.2f} ({100 * (b - a) / a:+.0f}%)'])
        lags = [median(r['accounts'][name]['lags'] or [0]) for r in runs]
        rows.append([name, 'atraso do bot, mediana (min)', f'{lags[0]:.0f}', f'{lags[1]:.0f}', ''])
    return table(['Conta', 'Marco (dia)', *(f'{r["speed"]:g}×' for r in runs), 'Diferença'], rows)
