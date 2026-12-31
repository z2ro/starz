"""Universe speed.

1 is the designed pace. A test universe may run faster (``STARZ_SPEED``): production,
research, construction, shipbuilding, defence work, travel, Stargrave assembly, the energy of
a Stargrave and the beginner protection all scale together. Orders already placed keep the due
time they were given. Day-scale reaction windows (stellar custody, bombardment preparation) and
the extinction by inactivity are not scaled.
"""
from math import ceil, isfinite

SPEED = 1.0


def configure(speed: float) -> None:
    global SPEED
    if not isfinite(speed) or speed <= 0:
        raise ValueError('STARZ_SPEED deve ser um número positivo')
    SPEED = float(speed)


def seconds(value: float) -> int:
    """A designed duration in real seconds at the current speed."""
    return max(1, ceil(value / SPEED))
