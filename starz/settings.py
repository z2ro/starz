"""Environment is read here, never in the simulation or mapper."""
import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    database_url: str
    universe_seed: str
    test_database_url: str | None
    campaign: bool = False
    persistent: bool = False
    speed: float = 1.0
    dev_unlock: bool = False

    @classmethod
    def from_env(cls):
        return cls(
            database_url=os.environ.get('DATABASE_URL', ''),
            universe_seed=os.environ.get('STARZ_UNIVERSE_SEED', 'STARZ-ALPHA'),
            test_database_url=os.environ.get('TEST_DATABASE_URL'),
            campaign=os.environ.get('STARZ_CAMPAIGN', '0') == '1',
            persistent=os.environ.get('STARZ_PERSISTENT', '0') == '1',
            speed=float(os.environ.get('STARZ_SPEED', '1')),
            dev_unlock=os.environ.get('STARZ_DEV_UNLOCK', '0') == '1',
        )
