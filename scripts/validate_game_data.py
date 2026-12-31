from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).parents[1]))
from starz.data import Catalog


if __name__ == "__main__":
    root = Path(__file__).parents[1]
    catalog = Catalog.load(root / "game_data", root / "persistent_data")
    print("validated", sum(len(items) for items in catalog.items.values()), "content items")
