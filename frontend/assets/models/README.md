# StarZ visual assets

The local model is loaded by `frontend/src/visual/AssetRegistry.ts`:

- `horizon.glb` — `scout_hull` / Horizon exploration corvette

It is authored by a deterministic Blender script in `tools/blender/` and
exported as GLB 2.0 with Principled materials embedded. To regenerate it from
the repository root:

```sh
PYTHONPATH=/path/to/blender-python-site blender -b --factory-startup --python tools/blender/build_horizon.py
```

Blender 3.0.1's glTF exporter needs a compatible NumPy installation. The
current authoring convention is Blender Z-up with `+Z` as the Horizon forward
axis, and the origin is centered on the visual mass. Horizon is roughly one unit
long; the registry applies a small scene scale when placing it beside the planet.

Only original or license-compatible assets may replace this file. The
renderer keeps its procedural fallback when the file is absent or fails to load.

The asset registry caches source scenes and clones instances. Scene cleanup
must not dispose shared cached resources.
