"""Plain Portuguese for what a player reads in the diary and in a refusal."""
from decimal import ROUND_CEILING, ROUND_DOWN, ROUND_HALF_UP, Decimal
from math import ceil

MODULES = {'containment': 'Contenção', 'shielding': 'Escudos', 'control': 'Controle', 'propulsion': 'Propulsão', 'weapons': 'Armamentos'}
MISSIONS = {'MOVE': 'reposicionamento', 'REINFORCE': 'reforço', 'SURVEY': 'exploração', 'COLONIZE': 'colonização',
            'TRANSPORT': 'transporte', 'ATTACK': 'ataque', 'ESPIONAGE': 'espionagem', 'RECON': 'reconhecimento',
            'EXPEDITION': 'expedição', 'STELLAR_DELIVERY': 'entrega estelar', 'CORE_PICKUP': 'transporte de núcleo'}
# What a Stargrave was ordered to do, by the mission of the order, before the name of the place.
STARGRAVE_ORDERS = {'move': 'movimento para', 'attack': 'ataque orbital em', 'bombard': 'bombardeio em'}
# How the operation of a Stargrave ended; the order keeps the key.
OPERATIONS = {
    'completed': 'concluído',
    'cancelled': 'cancelado',
    'capability_lost': 'interrompido, porque a unidade perdeu a contenção, o controle ou a propulsão',
    'hostility_or_capability_lost': 'não realizado, porque o alvo saiu do alcance ou da guerra, ou o armamento foi perdido',
    'orbital_superiority_lost': 'não realizado, porque a superioridade orbital foi perdida',
    'target_extinct': 'não realizado, porque o império do alvo foi extinto',
}
BOMBARDMENT_INTERRUPTED = 'não realizado, porque a unidade foi destruída ou perdeu a contenção, o controle ou os armamentos'
# Why a bombardment did not come, for its target. What the Stargrave lost is not said: the target does not see it.
BOMBARDMENT_CANCELLED = {
    'war_over': 'a guerra acabou',
    'capability_lost': 'a Stargrave perdeu a capacidade de bombardear',
    'orbital_superiority_lost': 'a Stargrave não tinha mais superioridade orbital',
    'cancelled': 'o atacante cancelou a ordem',
}
# The same for the owner of the Stargrave, when the bombardment ends before its time.
BOMBARDMENT_ENDED = {
    'war_over': 'não realizado, porque a guerra acabou',
    'cancelled': 'não realizado, porque você cancelou a ordem',
}


def name(catalog, key):
    return next((items[key].name for items in catalog.items.values() if key in items), key)


def amount(value, rounding=ROUND_HALF_UP):
    rounded = Decimal(str(value)).quantize(Decimal('.1'), rounding)
    if value > 0 and not rounded:
        return 'menos de 0,1'
    return f'{rounded:,}'.removesuffix('.0').translate(str.maketrans(',.', '.,'))


def short_amount(value):
    """What one has of a requirement that is not met: rounded down, so that it never looks like enough."""
    return amount(value, ROUND_DOWN)


def needed_amount(value):
    """What a cost asks for: rounded up, so that what one has never looks like enough."""
    return amount(value, ROUND_CEILING)


def cargo(catalog, goods):
    return ', '.join(f'{name(catalog, key)} {amount(n)}' for key, n in goods.items())


def duration(seconds):
    minutes, seconds = divmod(ceil(seconds), 60)
    hours, minutes = divmod(minutes, 60)
    return ' '.join(f'{n} {unit}' for n, unit in ((hours, 'h'), (minutes, 'min'), (seconds, 's')) if n)


def fleet(title):
    """The stored name of a fleet, ``TRANSPORT · 1 naves``, as a player says it."""
    mission, _, ships = title.partition(' · ')
    if mission not in MISSIONS:
        return title
    return f'Frota de {MISSIONS[mission]} ({"1 nave" if ships == "1 naves" else ships})'


def own_fleet(stored):
    """A fleet for the screens of its owner, with the ships that it has now: the stored name keeps the number of the start."""
    mission = stored['name'].partition(' · ')[0]
    return fleet(f"{mission} · {len(stored['ship_ids'])} naves") if mission in MISSIONS else stored['name']


def place(name, coordinates):
    """A planet by its name, which counts the planets of a system from 1, and its system."""
    return f'{name} ({coordinates[0]}:{coordinates[1]})' if coordinates else name


def stargrave_order(mission, where, end):
    return f'Operação Stargrave: {STARGRAVE_ORDERS[mission]} {where} {end}.'


def fleet_home(title, where, count, sent):
    """The return of a fleet with what is left of the ships that were sent. Its stored name keeps their first number."""
    ships = f'{count} de {sent} naves' if sent > count else '1 nave' if count == 1 else f'{count} naves'
    return f'{fleet(title).partition(" (")[0]} retornou {where} com {ships}.'



# What was ordered about a sealed core, by the kind of the operation, before the name of the place where the core was.
CORE_ORDERS = {'claim': 'Reivindicação', 'conquer': 'Conquista', 'offer': 'Transferência', 'rebuild': 'Reconstrução',
               'decommission': 'Selagem', 'repatriate': 'Repatriação', 'withdraw': 'Retirada'}
CORE_COMPLETED = {
    'claim': 'concluída: a custódia é sua',
    'conquer': 'concluída: a custódia é sua',
    'rebuild': 'concluída: a Stargrave é sua e está operacional',
    'decommission': 'concluída: ele agora é uma relíquia',
    'withdraw': 'concluída',
}
# Why it ended before, by the reason that the ledger or the operation keeps.
CORE_ENDED = {
    'cancelled': 'cancelada por você',
    # The holder of the core does not read that somebody conquers it.
    'superseded': 'encerrada: ele não pode mais ser transferido',
    'contested': 'não concluída, porque a órbita está em disputa',
    'presence_or_authorization_lost': 'não concluída, porque o planeta não é mais seu ou não tem naves militares suas em operação',
    'location_or_custody_changed': 'não concluída, porque a custódia, o local do núcleo ou a guerra mudou',
    'pickup_authorization_lost': 'não realizada, porque a custódia, a autorização, a carga ou a frota mudou, ou a órbita está em disputa',
    'destination_unavailable': 'não concluída, porque o planeta de destino não é mais seu',
    'return_anchor_unavailable': 'sem chegada, porque o planeta de retorno não é mais seu',
}
CORE_HELD = {
    'no_reachable_owned_anchor': 'nenhum planeta seu está ao alcance',
    'carrier_unavailable': 'as naves não podem levar a carga',
}


def core_order(kind, where, end):
    return f'{CORE_ORDERS[kind]} do núcleo em {where} {end}.'


def _offer(relation, proposed):
    return 'aliança' if proposed == 'allied' else 'fim da aliança' if relation == 'allied' else 'paz'


def diplomatic_act(name, intent, before, own):
    """What the other side reads of an act that changed the relation ``before``. Without a name: what the one who acts reads.

    ``own``: the proposal that was open, if any, came from the empire that acts now.
    """
    name, your, to = (name, 'sua ', ' a você') if name else ('você', '', '')
    status, proposed = before['status'], before.get('proposal_status', 'allied')
    pending = _offer(status, proposed)
    if intent == 'accept':
        end = {'war': ' A guerra acabou.', 'allied': ' A aliança acabou.' if proposed == 'neutral' else ''}
        return f'{name} aceitou a {your}proposta de {pending}.{end.get(status, "")}'
    if intent == 'war':
        if status != 'war':
            return f'{name} {"rompeu a aliança e " if status == "allied" else ""}declarou guerra{to}.'
        return f'{name} {"retirou a " if own else f"recusou a {your}"}proposta de {pending}. A guerra continua.'
    offer = _offer(status, 'allied' if intent == 'propose' else 'neutral')
    article = {'aliança': 'uma', 'paz': 'a', 'fim da aliança': 'o'}[offer]
    replaced = f', no lugar da {your}proposta de {pending}' if before['proposal'] and not own else ''
    return f'{name} propôs {article} {offer}{replaced}.'


def allied_act(act, friends, enemy):
    """What an ally reads of a war or a peace. ``friends``: one of the two sides, or both, when the reader is allied to both."""
    one, many = {'war': ('entrou em guerra', 'entraram em guerra'), 'peace': ('fez as pazes', 'fizeram as pazes')}[act]
    if len(friends) == 2:
        return f'Seus aliados {" e ".join(friends)} {many}.'
    return f'Seu aliado {friends[0]} {one} com {enemy}.'


def stargrave_lost(own, other, where, wait):
    """What the owner of a destroyed Stargrave reads, and who destroyed it."""
    event = f'Sua Stargrave foi destruída por {other} em {where}.' if own else f'Você destruiu a Stargrave de {other} em {where}.'
    return (f'{event} O núcleo selado ficou em órbita: depois de {duration(wait)}, '
            'o dono do planeta pode reivindicar ou conquistar a custódia dele.')
