"""Experimental D08 parameters and side-effect-free Combat 3.0 helpers."""
from math import ceil, isfinite

from ..data import DataValidationError
from ..progression import level


# Trial values, not approved production balance.
EXPERIMENTS = {
    'conservative': {'shield': 1.1, 'hull': .9, 'delay': .1, 'delay_cap': 600},
    'intermediate': {'shield': 1.25, 'hull': .8, 'delay': .25, 'delay_cap': 1800},
    'elevated': {'shield': 1.4, 'hull': .7, 'delay': .4, 'delay_cap': 3600},
}

SUBSYSTEMS = ('containment', 'shielding', 'control', 'propulsion', 'weapons')

# Exceptional unit, never a hull/engine catalog entry. Strength chosen on 31/12/2026 (balance.md 4.9).
# Stored units keep absolute values: a new maximum needs a migration like d09000000001.
# ``energy_regen`` is per second of the designed pace; STARZ_SPEED multiplies it.
STELLAR_RULES = {
    'structural_hp': 160_000, 'subsystem_hp': 12_000, 'shield_capacity': 40_000,
    'energy_capacity': 10000, 'containment_floor': 1000, 'energy_regen': 1,
    'weapon_energy': 400, 'shield_energy': 200, 'weapon_damage': 2500,
    'armor': 2, 'gravitational_speed': 1, 'travel_energy_per_distance': 100,
    'bombard_energy': 2000, 'bombard_damage': 2000,
}
# What a shot of a Stargrave passes through: the damage that is left when it destroys one of these goes on to the
# next of these (chosen on 31/12/2026, balance.md 4.9). Empty: each shot ends at its first target, as before.
STELLAR_SHOT_PASSES = ('ship',)
BOMBARD_PREPARATION = {'conservative': 86400, 'intermediate': 64800, 'elevated': 43200}


def experiment_rules(experiment):
    if not isinstance(experiment, str) or experiment not in EXPERIMENTS:
        raise DataValidationError('Experimento de combate inválido.')
    return EXPERIMENTS[experiment]


def combat_config(config=None):
    result = {'version': 1, 'doctrine': 'balanced', 'weapon_profile': 'standard',
              'experiment': 'intermediate'}
    if config is not None:
        if not isinstance(config, dict) or config.keys() - (result.keys() | {'target_subsystem', 'target_stellar_id'}):
            raise DataValidationError('Configuração de combate inválida.')
        result.update(config)
    if type(result['version']) is not int or result['version'] != 1:
        raise DataValidationError('Versão de combate inválida.')
    if result['doctrine'] not in ('balanced', 'interception', 'rupture'):
        raise DataValidationError('Doutrina de combate inválida.')
    if result['weapon_profile'] not in ('standard', 'anti_shield'):
        raise DataValidationError('Perfil de arma inválido.')
    experiment_rules(result['experiment'])
    if result.get('target_stellar_id') is not None:
        if not isinstance(result['target_stellar_id'], str) or not 0 < len(result['target_stellar_id']) <= 128:
            raise DataValidationError('Alvo estelar inválido.')
    if result.get('target_subsystem') is not None:
        if result['target_subsystem'] not in SUBSYSTEMS or not result.get('target_stellar_id'):
            raise DataValidationError('Alvo de subsistema inválido.')
    return result


def ew_contest(emitter_engine, units, observer_engine, experiment='intermediate'):
    """True only for effective EW; callers supply actual local/participating units.

    Experimental contest: sensors + computing, strict advantage; ties resist.
    Multiple living Odyssey provide redundancy, never additional strength.
    """
    experiment_rules(experiment)
    if level(emitter_engine.state, 'electronic_warfare') < 1:
        return False
    if not any(u['kind'] == 'ship' and u['type'] == 'odyssey_hull' and u['hp'] > 0
               for u in units):
        return False
    strength = sum(level(emitter_engine.state, key) for key in ('sensor_array', 'computing'))
    resistance = sum(level(observer_engine.state, key) for key in ('sensor_array', 'computing'))
    return strength > resistance


def interdiction_delay(duration, experiment='intermediate'):
    rules = experiment_rules(experiment)
    if isinstance(duration, bool) or not isinstance(duration, (int, float)) or not isfinite(duration) or duration < 0:
        raise DataValidationError('Duração de viagem inválida.')
    return min(ceil(duration * rules['delay']), rules['delay_cap'])
