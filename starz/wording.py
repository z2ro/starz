"""Plain Portuguese for what a player reads in the diary and in a refusal."""
from decimal import ROUND_CEILING, ROUND_DOWN, ROUND_HALF_UP, Decimal
from math import ceil

RELATIONS = {'war': 'em guerra', 'allied': 'aliança', 'neutral': 'neutro'}
MODULES = {'containment': 'Contenção', 'shielding': 'Escudos', 'control': 'Controle', 'propulsion': 'Propulsão', 'weapons': 'Armamentos'}
MISSIONS = {'MOVE': 'reposicionamento', 'REINFORCE': 'reforço', 'SURVEY': 'exploração', 'COLONIZE': 'colonização',
            'TRANSPORT': 'transporte', 'ATTACK': 'ataque', 'ESPIONAGE': 'espionagem', 'RECON': 'reconhecimento',
            'EXPEDITION': 'expedição', 'STELLAR_DELIVERY': 'entrega estelar', 'CORE_PICKUP': 'transporte de núcleo'}
# How the operation of a Stargrave ended; the order keeps the key.
OPERATIONS = {
    'completed': 'concluída',
    'cancelled': 'cancelada',
    'capability_lost': 'interrompida, porque a unidade perdeu a contenção, o controle ou a propulsão',
    'hostility_or_capability_lost': 'sem ataque, porque o alvo saiu do alcance ou da guerra, ou o armamento foi perdido',
    'orbital_superiority_lost': 'sem bombardeio, porque a superioridade orbital foi perdida',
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
