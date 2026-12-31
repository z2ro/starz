from __future__ import annotations

from dataclasses import asdict, dataclass
import hashlib
from .data import Catalog, DataValidationError


def _unit(seed: str, *parts: object) -> float:
    digest = hashlib.sha256(":".join(map(str, (seed, *parts))).encode()).digest()
    return int.from_bytes(digest[:8], "big") / 2**64


@dataclass(frozen=True)
class Star:
    stellar_class: str
    mass: float
    luminosity: float
    age: float
    activity: float


@dataclass(frozen=True)
class Planet:
    id: str
    name: str
    mass: float
    radius: float
    gravity: float
    orbital_distance: float
    temperature: float
    atmosphere: str
    radiation: float
    magnetic_field: float
    water: float
    geological_activity: float
    mineral_profile: dict[str, float]
    usable_surface: float


@dataclass(frozen=True)
class StarSystem:
    id: str
    name: str
    x: int
    y: int
    star: Star
    planets: tuple[Planet, ...]
    selected_planet_index: int = 0
    # The other stars of a system with several, brightest first. None is brighter than ``star``.
    companions: tuple[Star, ...] = ()

    @property
    def planet(self) -> Planet:
        return self.planets[self.selected_planet_index]

    def to_dict(self) -> dict:
        value = asdict(self)
        value['planet'] = value['planets'][self.selected_planet_index]
        value.pop('selected_planet_index')
        return value


def _choose(items, value: float):
    ordered = sorted(items, key=lambda item: item.id)
    if not ordered:
        raise DataValidationError('nenhum arquétipo compatível')
    target = value * sum(item.weight for item in ordered)
    for item in ordered:
        target -= item.weight
        if target < 0:
            return item
    return ordered[-1]  # Floating-point rounding at the upper endpoint.


def star_count(seed: str, x: int, y: int, catalog: Catalog) -> int:
    """How many stars the system has, without generating it."""
    value = _unit(seed, x, y, 'star_count')
    for rules in catalog.items['star_systems'].values():
        for count, share in sorted(rules.shares.items()):
            value -= share
            if value < 0:
                return count
    return 1


def generate_system(seed: str, x: int, y: int, catalog: Catalog) -> StarSystem:
    def u(key):
        return _unit(seed, x, y, key)

    def sample(limits, key):
        return limits[0] + u(key) * (limits[1] - limits[0])
    stellar = _choose(catalog.items['stars'].values(), u('class'))
    mass = sample(stellar.mass_range, 'mass')
    luminosity = stellar.luminosity_offset + mass**3 * sample(stellar.luminosity_scale_range, 'luminosity')
    activity = sample(stellar.activity_range, 'activity')
    star = Star(stellar.stellar_class, mass, luminosity, sample(stellar.age_range, 'age'), activity)
    companions = []
    for index in range(1, star_count(seed, x, y, catalog)):
        other = _choose(catalog.items['stars'].values(), u(f'class:star:{index}'))

        def lesser(limits, key):
            # A fraction of the draw of the main star, so the companion stays lighter and dimmer.
            return limits[0] + u(key) * u(f'{key}:star:{index}') * (limits[1] - limits[0])
        other_mass = lesser(other.mass_range, 'mass')
        companions.append(Star(
            other.stellar_class, other_mass,
            min(luminosity, other.luminosity_offset + other_mass**3 * lesser(other.luminosity_scale_range, 'luminosity')),
            sample(other.age_range, f'age:star:{index}'), sample(other.activity_range, f'activity:star:{index}'),
        ))
    companions.sort(key=lambda item: -item.luminosity)
    # The planets circle all the stars together, further out in proportion to the light of the companions. At the
    # orbits of a single star about 35 (two stars) and 60 per cent (three) fewer of them would be VIABLE.
    total_luminosity = sum((item.luminosity for item in companions), luminosity)
    highest_activity = max([activity, *(item.activity for item in companions)])
    planets = []
    for index in range(2 + int(u('planet_count') * 2)):
        suffix = '' if index == 0 else f':{index}'
        archetype = _choose([p for p in catalog.items['planets'].values() if stellar.id in p.star_archetypes], u(f'planet_class{suffix}'))
        orbital_distance = sample(archetype.orbital_distance_range, f'orbit{suffix}') * (total_luminosity / luminosity)
        atmospheres = sorted(archetype.atmosphere_profiles)
        planets.append(Planet(
            id=f'planet-{x}-{y}-{index}',
            name=f"{chr(65 + int(u(f'name{suffix}') * 26))}{100 + int(u(f'name2{suffix}') * 900)}-{abs(x) + abs(y)} {index + 1}",
            mass=sample(archetype.mass_range, f'pmass{suffix}'),
            radius=sample(archetype.radius_range, f'radius{suffix}'),
            gravity=sample(archetype.gravity_range, f'gravity{suffix}'),
            orbital_distance=orbital_distance,
            temperature=archetype.temperature_base + archetype.temperature_scale * total_luminosity / orbital_distance,
            atmosphere=atmospheres[int(u(f'atmosphere{suffix}') * len(atmospheres))],
            radiation=highest_activity * sample(archetype.radiation_range, f'shield{suffix}'),
            magnetic_field=sample(archetype.magnetic_field_range, f'magnetic{suffix}'),
            water=sample(archetype.water_range, f'water{suffix}'),
            geological_activity=sample(archetype.geological_activity_range, f'geo{suffix}'),
            mineral_profile={key: sample(limits, f'mineral:{key}{suffix}') for key, limits in sorted(archetype.mineral_profile.items())},
            usable_surface=sample(archetype.usable_surface_range, f'surface{suffix}'),
        ))
    return StarSystem(f"system-{x}-{y}", f"Asterion {x:+d}:{y:+d}", x, y, star, tuple(planets), companions=tuple(companions))


def colonization_viability(planet: Planet, rules) -> str:
    survivable = (
        rules.survivable_gravity_range[0] <= planet.gravity <= rules.survivable_gravity_range[1]
        and rules.survivable_temperature_range[0] <= planet.temperature <= rules.survivable_temperature_range[1]
        and planet.radiation <= rules.survivable_max_radiation
    )
    if not survivable:
        return 'UNINHABITABLE'
    viable = (
        rules.viable_gravity_range[0] <= planet.gravity <= rules.viable_gravity_range[1]
        and rules.viable_temperature_range[0] <= planet.temperature <= rules.viable_temperature_range[1]
        and planet.radiation <= rules.viable_max_radiation
        and planet.water >= rules.viable_min_water
    )
    return 'VIABLE' if viable else 'HOSTILE'
