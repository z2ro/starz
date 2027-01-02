from __future__ import annotations

from math import hypot
from sqlalchemy import select, func
from sqlalchemy.orm import Session
from pathlib import Path
from contextlib import asynccontextmanager
from uuid import UUID

from fastapi import Body, FastAPI, HTTPException, Query, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from .persistent.security import current_empire, COOKIE, token_hash
from .persistent.lifecycle import record_access
from .persistent.combat import berth
from .persistent.service import PersistentStore, can_colonize, colonization_status
from .persistent.routes import router as persistent_router
from .db.models import Notice, PlayerSession, PlayerAccount, Planet, StarSystem, StellarUnit, UniverseOrder
import asyncio
import logging
from sqlalchemy import text
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from .data import Catalog, DataValidationError
from .db.store import database_engine, epoch
from .settings import Settings
from . import pace, devtools, wording
from .effects import unlocked_content
from .progression import building_quote, research_quote, effect
from .universe import generate_system

ROOT = Path(__file__).resolve().parent.parent
settings_at_import = Settings.from_env()
pace.configure(settings_at_import.speed)
catalog = Catalog.load(ROOT / 'game_data', ROOT / 'persistent_data')


@asynccontextmanager
async def lifespan(app):
    settings = Settings.from_env()
    database = database_engine(settings.database_url)
    task = None
    try:
        store = PersistentStore(database, catalog, settings.universe_seed)
        app.state.store = store
        async def heartbeat():
            while True:
                try:
                    await asyncio.to_thread(store.tick)
                except Exception:
                    logging.exception('Persistent universe heartbeat failed')
                await asyncio.sleep(2)
        task = asyncio.create_task(heartbeat())
        yield
    finally:
        if task:
            task.cancel()
            try: await task
            except asyncio.CancelledError: pass
        database.dispose()


app = FastAPI(title="StarZ", version="0.1.0", lifespan=lifespan)
app.include_router(persistent_router)


@app.middleware('http')
async def account_context(request: Request, call_next):
    if not request.url.path.startswith('/api/'):
        return await call_next(request)
    path = request.url.path
    if request.method not in {'GET','HEAD','OPTIONS'}:
        origin = request.headers.get('origin')
        if request.headers.get('x-starz-request') != '1' or (origin and origin != f'{request.url.scheme}://{request.headers.get("host")}'):
            return JSONResponse({'detail':'Origem ou proteção CSRF inválida.'},status_code=403)
    public = {'/api/catalog','/api/auth/login','/api/auth/register','/api/auth/recover'}
    if path in public:
        return await call_next(request)
    with Session(app.state.store.database) as session:
        account = session.scalar(select(PlayerAccount).join(PlayerSession).where(PlayerSession.token_hash == token_hash(request.cookies.get(COOKIE,'')), PlayerSession.expires_at > func.now()))
        empire_id = account.empire_id if account else None
    if empire_id is None:
        return JSONResponse({'detail':'Entre na sua conta para acessar o império.'},status_code=401)
    if not await run_in_threadpool(record_access, app.state.store, account):
        return JSONResponse({'detail':'Seu império foi extinto por inatividade. Entre de novo para fundar outro.'},status_code=401)
    token = current_empire.set(empire_id)
    try:
        return await call_next(request)
    finally:
        current_empire.reset(token)


app.mount("/static", StaticFiles(directory=ROOT / "frontend" / "dist", check_dir=False), name="static")


class BuildRequest(BaseModel):
    id: str
    planet_id: str | None = None


class PlanetRequest(BaseModel):
    planet_id: str | None = None


class ResearchRequest(BaseModel):
    id: str
    planet_id: str | None = None


class BuildShipRequest(BaseModel):
    planet_id: str | None = None
    hull_id: str = 'scout_hull'
    propulsion_id: str = 'chemical_drive'
    fuel_id: str = 'ion_fuel'


def action(call, *, planet_id=None):
    try:
        return app.state.store.run(current_empire.get(), call, planet_id=planet_id)
    except DataValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get('/health')
def health():
    with app.state.store.database.connect() as connection:
        connection.execute(text('SELECT 1'))
    return {'app': 'ok', 'database': 'ok'}


@app.get("/")
def index():
    return FileResponse(ROOT / "frontend" / "dist" / "index.html")


def own_stargraves(session, empire):
    """Where each Stargrave of this empire stands, and for one on its way where it arrives and when. No other empire gets this."""
    units = []
    for unit, system in session.execute(
            select(StellarUnit, StarSystem).join(StarSystem, StarSystem.id == StellarUnit.system_id)
            .where(StellarUnit.universe_id == empire.universe_id, StellarUnit.empire_id == empire.id,
                   StellarUnit.state.in_(('operational', 'damaged', 'incapacitated', 'transit')))
            .order_by(StellarUnit.created_at, StellarUnit.id)):
        item = {'id': str(unit.id), 'state': unit.state, 'x': system.x, 'y': system.y}
        if unit.state == 'transit':
            order = session.get(UniverseOrder, UUID(unit.payload['active_order_id']))
            destination = session.get(StarSystem, session.get(Planet, UUID(order.payload['target_planet_id'])).system_id)
            item.update(destination_x=destination.x, destination_y=destination.y,
                        departure_at=order.payload['result']['departure_at'], arrival_at=epoch(order.due_at))
        units.append(item)
    return units


@app.get("/api/state")
def state(planet_id: str | None = None):
    def snapshot(session, empire, engine):
        stargraves = own_stargraves(session, empire)
        times = session.scalars(select(Notice.created_at).where(Notice.empire_id == empire.id).order_by(Notice.sequence.desc()).limit(5))
        # The time of each of the notices, in their order.
        return {**state_snapshot(engine), 'notice_times': [epoch(at) for at in times], **({'stargraves': stargraves} if stargraves else {})}
    try:
        return app.state.store.transaction(current_empire.get(), snapshot, planet_id)
    except DataValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get('/api/planets')
def planets():
    return action(lambda engine: planet_list(engine))


@app.get('/api/planets/{planet_id}')
def planet_detail(planet_id: str):
    return action(state_snapshot, planet_id=planet_id)


@app.get('/api/catalog')
def game_catalog():
    kinds = ('resources', 'districts', 'technologies', 'ships', 'propulsion', 'fuels', 'travel_modes', 'defenses')
    return {kind: [item.model_dump() for _, item in sorted(catalog.items[kind].items())] for kind in kinds}


def galaxy_snapshot(engine, center: tuple[int, int], radius: int):
    home = (engine.state.home_system_x if engine.state.home_system_x is not None else engine.state.system_x, engine.state.home_system_y if engine.state.home_system_y is not None else engine.state.system_y)
    valid_centers = {home, *((fleet['x'], fleet['y']) for fleet in engine.state.fleets if fleet['status'] == 'ARRIVED')}
    if center not in valid_centers:
        raise DataValidationError('centro do mapa deve ser o planeta natal ou uma frota em sistema')
    systems, ready = [], can_colonize(engine)
    for x in range(center[0] - radius, center[0] + radius + 1):
        for y in range(center[1] - radius, center[1] + radius + 1):
            level = engine.knowledge_level(x, y)
            item = {'id': f'{x}:{y}', 'x': x, 'y': y, 'distance': round(hypot(x - center[0], y - center[1]), 2), 'home': (x, y) == home, 'knowledge_level': level}
            if level == 'SURVEYED':
                system = generate_system(engine.state.seed, x, y, engine.catalog)
                planets = []
                owned = {(item['x'], item['y'], item['planet_index']): item for item in engine.state.planets}
                for index, planet in enumerate(system.planets):
                    status = colonization_status(engine, x, y, index, ready)
                    owner = 'OWNED' if (x, y, index) in owned else ('OCCUPIED' if engine.planet_key(x, y, index) in engine.state.occupied_planets else 'UNCLAIMED')
                    planets.append({
                        'planet_index': index, 'name': planet.name, 'gravity': planet.gravity,
                        'temperature': planet.temperature, 'water': planet.water, 'radiation': planet.radiation,
                        'viability': status.get('viability'), 'ownership': owner,
                        'colonization': {**status, 'population': engine.colonization_rules.population, 'cost': engine.colonization_rules.cost},
                    })
                item.update({
                    'id': system.id, 'name': system.name,
                    'star': {'stellar_class': system.star.stellar_class, 'luminosity': system.star.luminosity, 'activity': system.star.activity, **engine.state.stellar_states.get(f'{x}:{y}',{})},
                    'companions': [{'stellar_class': star.stellar_class, 'luminosity': star.luminosity, 'activity': star.activity} for star in system.companions],
                    'planet': {'name': system.planet.name, 'gravity': system.planet.gravity, 'temperature': system.planet.temperature, 'water': system.planet.water, 'radiation': system.planet.radiation},
                    'planets': planets,
                })
            systems.append(item)
    return {'center': list(center), 'home': list(home), 'radius': radius, 'systems': systems}


@app.get('/api/galaxy')
def galaxy(
    radius: int = Query(2, ge=1, le=3),
    center_x: int | None = Query(None, ge=-100, le=100),
    center_y: int | None = Query(None, ge=-100, le=100),
):
    if (center_x is None) != (center_y is None):
        raise HTTPException(status_code=422, detail='center_x e center_y devem ser informados juntos')
    return action(lambda engine: galaxy_snapshot(engine, (engine.state.system_x, engine.state.system_y) if center_x is None else (center_x, center_y), radius))


def operation(fleet):
    """What a fleet does. One that arrived and has no order left waits where it is, however it came."""
    doing = fleet.get('operation', fleet.get('mission', 'MOVE'))
    return 'STATIONED' if fleet['status'] == 'ARRIVED' and doing == 'MOVE' else doing


def ship_places(engine):
    """The planet of the player where each ship stands: an order from that planet, and from no other one in its system, takes it.

    The rule of ``local_defenders`` for all planets in one pass. A ship in assembly has the planet where it is built, so that
    the screen knows its place when it is ready.
    """
    s = engine.state
    own, recorded = {planet['id'] for planet in s.planets}, s.universe.get('fleet_planets', {})
    worlds = {(planet['x'], planet['y'], planet['planet_index']): planet['id'] for planet in s.planets}
    fleet_of, at, places = {}, {}, {}
    for fleet in s.fleets:
        for id in fleet['ship_ids']:
            fleet_of.setdefault(id, fleet)
        if fleet['status'] != 'ARRIVED':
            at[fleet['id']] = None
        elif fleet.get('mission') == 'COLONIZE':
            at[fleet['id']] = worlds.get((fleet['x'], fleet['y'], fleet['target_planet_index']))
        elif fleet['id'] in recorded:
            at[fleet['id']] = berth(s, recorded[fleet['id']], fleet['x'], fleet['y'])
    for ship in s.ships:
        fleet, place = fleet_of.get(ship['id']), ship.get('origin_planet_id')
        if fleet and ship['ready_at'] <= s.last_updated:
            if fleet['id'] in at:
                place = at[fleet['id']]
            elif (fleet['x'], fleet['y']) != (ship.get('system_x'), ship.get('system_y')):
                place = None
        places[ship['id']] = place if place in own else None
    return places


def state_snapshot(engine):
    system = engine.system()
    standing = ship_places(engine)
    capacities = engine.capacities()
    return {"ship_health": engine.state.universe.get("ship_health",{}), "defenses": engine.state.defenses, "storage": engine.storage_limits(), "speed": pace.SPEED, "first_session": engine.first_session(), "dev_unlock": settings_at_import.dev_unlock, "science": engine.science(), "research_domains": engine.state.universe.get("research_domains"), "economic_districts": [d.model_dump() for d in engine.economic_catalog().items['districts'].values()], "building_quotes": {k: building_quote(engine.catalog, engine.state, k) for k in engine.catalog.items['districts'] if engine.state.districts.get(k, 0) < 50}, "research_work": research_quote(engine.catalog, engine.state, engine.state.research['active'])['work'] if engine.state.research['active'] else None, "empire_levels": engine.state.universe.get("levels", {}), "observed_at": engine.state.last_updated, "system": system.to_dict(), "active_planet": {"id": engine.state.planet_id, "planet_index": engine.state.planet_index, "home": engine.state.planet_id == engine.state.home_planet_id}, "planets": planet_list(engine), "stocks": {key: round(value, 2) for key, value in engine.state.stocks.items()}, "capacities": capacities, "population": {"total": engine.state.population_total, "available": capacities["available_population"], "capacity": (100 + sum(engine.catalog.get("districts", key).population_capacity * level for key, level in engine.state.districts.items())) * (1 + effect(engine.catalog, engine.state, "population"))}, "districts": dict(engine.state.districts), "construction": list(engine.state.construction), "research": dict(engine.state.research), "ships": [{**ship, "planet_id": standing[ship["id"]]} for ship in engine.state.ships], "fleets": [{**fleet, "name": wording.own_fleet(fleet), "operation": operation(fleet), "eta": max(0, round(fleet["arrival_at"] - engine.state.last_updated)) if fleet["status"] == "TRANSIT" else 0} for fleet in engine.state.fleets], "notices": engine.state.notices[:5], "travel_modes": [item.model_dump() for _, item in sorted(catalog.items['travel_modes'].items())], "unlocked_content": sorted(unlocked_content(catalog, engine.state.research['completed']))}


def planet_list(engine):
    result = []
    for item in engine.state.planets:
        physical = generate_system(engine.state.seed, item['x'], item['y'], engine.catalog).planets[item['planet_index']]
        result.append({**item, 'name': physical.name, 'stocks': {key: round(value, 2) for key, value in engine.state.stocks_by_planet.get(item['id'], {}).items()}})
    return result


@app.post("/api/build")
def build(request: BuildRequest):
    return action(lambda engine: engine.build(request.id, now=engine.state.last_updated), planet_id=request.planet_id)


@app.post("/api/dev/unlock")
def dev_unlock(request: PlanetRequest | None = None):
    """Local development only: everything built, researched and stocked for the caller's active planet."""
    if not settings_at_import.dev_unlock:
        raise HTTPException(status_code=404, detail='Not Found')
    return action(devtools.unlock, planet_id=request.planet_id if request else None)


@app.post("/api/demolish")
def demolish(request: BuildRequest):
    return action(lambda engine: engine.demolish(request.id, now=engine.state.last_updated), planet_id=request.planet_id)


@app.post("/api/research")
def research(request: ResearchRequest):
    return action(lambda engine: engine.research(request.id, now=engine.state.last_updated), planet_id=request.planet_id)


@app.post("/api/build-ship")
def build_ship(request: BuildShipRequest = Body(default=BuildShipRequest())):
    return action(lambda engine: engine.build_ship(request.hull_id, request.propulsion_id, request.fuel_id, now=engine.state.last_updated), planet_id=request.planet_id)
