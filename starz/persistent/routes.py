"""HTTP boundary: credentials, session ownership, strict finite mission payloads."""
from collections import defaultdict, deque
from threading import Lock
from time import time
from uuid import UUID
from urllib.parse import urlsplit
import secrets

from fastapi import APIRouter, Request, Response, HTTPException
from fastapi.exceptions import RequestValidationError
from fastapi.routing import APIRoute
from pydantic import BaseModel, Field
from typing import Literal
from sqlalchemy import select, delete, update
from sqlalchemy.orm import Session
from ..db import models as m
from ..db.store import utc, epoch
from ..data import DataValidationError
from ..progression import effect
from ..economy import recruit_cost
from .security import COOKIE, SESSION_SECONDS, current_empire, password_hash, verify_password, token_hash, random_code, code_hash, verify_code


class AccountRoute(APIRoute):
    """FastAPI repeats the refused input in its answer. Here that is a password or a code."""
    def get_route_handler(self):
        handler=super().get_route_handler()
        async def discreet(request):
            try:return await handler(request)
            except RequestValidationError as exc:
                raise RequestValidationError([{k:v for k,v in error.items() if k!='input'} for error in exc.errors()]) from None
        return discreet


router=APIRouter()
accounts=APIRouter(route_class=AccountRoute)
attempts=defaultdict(deque)
rate_lock=Lock()


class Credentials(BaseModel):
    username: str = Field(pattern=r'^[a-zA-Z][a-zA-Z0-9_]{2,23}$')
    password: str = Field(min_length=12,max_length=128)


class Recovery(Credentials):
    code: str = Field(min_length=1,max_length=128)


class CurrentPassword(BaseModel):
    password: str = Field(min_length=1,max_length=128)


def throttle(request):
    key=request.client.host if request.client else 'local'
    now=time()
    with rate_lock:
        q=attempts[key]
        while q and q[0]<now-60:q.popleft()
        if len(q)>=15:raise HTTPException(429,'Muitas tentativas; aguarde um minuto.')
        q.append(now)
        if len(attempts)>2048:
            for k in list(attempts):
                if not attempts[k] or attempts[k][-1]<now-60:attempts.pop(k,None)


def account_view(account):
    return {'username':account.username,'empire_id':str(account.empire_id),'extinction_notice_at':epoch(account.extinction_notice_at),'has_recovery_code':account.recovery_code_hash is not None}


def issue(session,account,response,request):
    token=secrets.token_urlsafe(32)
    session.add(m.PlayerSession(token_hash=token_hash(token),account_id=account.id,expires_at=utc(time()+SESSION_SECONDS)))
    response.set_cookie(COOKIE,token,max_age=SESSION_SECONDS,httponly=True,samesite='strict',secure=request.url.scheme=='https',path='/api')
    return account_view(account)


def enter(store,session,account,now,response,request):
    """Open a session. An account whose empire is extinct founds a new one. The caller holds the universe lock."""
    extinct_at=session.get(m.Empire,account.empire_id).extinct_at
    if extinct_at is not None:
        try:account.empire_id=store.create_player(session,account.username).id
        except DataValidationError as exc:raise HTTPException(409,str(exc)) from exc
        account.extinction_notice_at=extinct_at
    account.last_access_at=max(account.last_access_at,utc(now))
    return issue(session,account,response,request)


@accounts.post('/api/auth/register')
def register(body:Credentials,request:Request,response:Response):
    store=request.app.state.store;throttle(request)
    hashed=password_hash(body.password);code=random_code()
    with Session(store.database) as session,session.begin():
        store.lock(session)
        if session.scalar(select(m.PlayerAccount).where(m.PlayerAccount.username==body.username.lower())):raise HTTPException(409,'Nome indisponível.')
        empire=store.create_player(session,body.username.lower())
        account=m.PlayerAccount(username=body.username.lower(),password_hash=hashed,empire_id=empire.id,created_at=utc(time()),last_access_at=utc(store.clock()),recovery_code_hash=code_hash(code))
        session.add(account);session.flush()
        return {**issue(session,account,response,request),'recovery_code':code}


@accounts.post('/api/auth/login')
def login(body:Credentials,request:Request,response:Response):
    store=request.app.state.store;throttle(request)
    with Session(store.database) as session,session.begin():
        account=session.scalar(select(m.PlayerAccount).where(m.PlayerAccount.username==body.username.lower()))
        encoded=account.password_hash if account else 'pbkdf2_sha256$'+'00'*16+'$'+'00'*32
        if not verify_password(body.password,encoded) or account is None:raise HTTPException(401,'Credenciais inválidas.')
        store.lock(session)
        now=store.clock()
        store.settle(session,store.universe(session),now)
        session.refresh(account,with_for_update=True)
        # A recovery or a reset may have ended this password, and the sessions, while this request waited.
        if account.password_hash!=encoded:raise HTTPException(401,'Credenciais inválidas.')
        return enter(store,session,account,now,response,request)


@accounts.post('/api/auth/recover')
def recover(body:Recovery,request:Request,response:Response):
    store=request.app.state.store;throttle(request)
    named=m.PlayerAccount.username==body.username.lower()
    with Session(store.database) as session:
        stored=session.scalar(select(m.PlayerAccount.recovery_code_hash).where(named))
    if not verify_code(body.code,stored):raise HTTPException(401,'Nome ou código de recuperação inválido.')
    # The slow hash runs without a connection and without a lock, and only for who has the code.
    hashed=password_hash(body.password);code=random_code()
    with Session(store.database) as session,session.begin():
        store.lock(session)
        now=store.clock()
        store.settle(session,store.universe(session),now)
        account=session.scalar(select(m.PlayerAccount).where(named).with_for_update().execution_options(populate_existing=True))
        # Another request may have used or replaced the code since it was read.
        if account.recovery_code_hash!=stored:raise HTTPException(401,'Nome ou código de recuperação inválido.')
        account.password_hash,account.recovery_code_hash=hashed,code_hash(code)
        session.execute(delete(m.PlayerSession).where(m.PlayerSession.account_id==account.id))
        return {**enter(store,session,account,now,response,request),'recovery_code':code}


@accounts.post('/api/auth/recovery-code')
def new_recovery_code(body:CurrentPassword,request:Request):
    store=request.app.state.store;throttle(request)
    owned=m.PlayerAccount.empire_id==current_empire.get()
    with Session(store.database) as session:
        encoded=session.scalar(select(m.PlayerAccount.password_hash).where(owned))
    if encoded is None or not verify_password(body.password,encoded):raise HTTPException(403,'Senha incorreta.')
    code=random_code()
    with Session(store.database) as session,session.begin():
        # The condition on the password refuses a request that a recovery or a reset has overtaken.
        changed=session.execute(update(m.PlayerAccount).where(owned,m.PlayerAccount.password_hash==encoded).values(recovery_code_hash=code_hash(code)))
        if not changed.rowcount:raise HTTPException(403,'Senha incorreta.')
    return {'recovery_code':code}


@accounts.post('/api/auth/logout')
def logout(request:Request,response:Response):
    store=request.app.state.store
    with Session(store.database) as session,session.begin():
        session.execute(delete(m.PlayerSession).where(m.PlayerSession.token_hash==token_hash(request.cookies.get(COOKIE,''))))
    response.delete_cookie(COOKIE,path='/api')
    return {'logged_out':True}


@accounts.get('/api/auth/me')
def me(request:Request):
    store=request.app.state.store
    with Session(store.database) as session:
        account=session.scalar(select(m.PlayerAccount).where(m.PlayerAccount.empire_id==current_empire.get()))
        return account_view(account)


@accounts.post('/api/auth/extinction-notice')
def extinction_notice_read(request:Request):
    store=request.app.state.store
    with Session(store.database) as session,session.begin():
        session.execute(update(m.PlayerAccount).where(m.PlayerAccount.empire_id==current_empire.get()).values(extinction_notice_at=None))
    return {'extinction_notice_at':None}


router.include_router(accounts)


class Mission(BaseModel):
    model_config={'extra':'forbid'}
    planet_id: UUID | None = None
    ship_ids:list[str]=Field(min_length=1,max_length=100)
    mission:Literal['MOVE','SURVEY','COLONIZE','TRANSPORT','ATTACK','ESPIONAGE','EXPEDITION','RECON','REINFORCE','STELLAR_DELIVERY']
    target_planet_id:UUID | None=None
    x:int=Field(default=0,ge=-100,le=100)
    y:int=Field(default=0,ge=-100,le=100)
    planet_index:int | None=Field(default=None,ge=0,le=20)
    cargo:dict[str,float]=Field(default_factory=dict,max_length=10)
    doctrine:Literal['balanced','interception','rupture']='balanced'
    weapon_profile:Literal['standard','anti_shield']='standard'
    target_stellar_id:UUID | None=None
    target_subsystem:Literal['containment','shielding','control','propulsion','weapons'] | None=None
    stellar_project_id:UUID | None=None
    module_ids:list[UUID]=Field(default_factory=list,max_length=50)


def perform(request,call,planet_id=None):
    try:return request.app.state.store.transaction(current_empire.get(),call,planet_id=planet_id)
    except (DataValidationError,ValueError) as exc:raise HTTPException(400,str(exc)) from exc


@router.get('/api/universe')
def overview(request:Request,planet_id:UUID | None=None):
    return perform(request,lambda session,empire,e:request.app.state.store.overview(session,empire,e),planet_id)


@router.post('/api/universe/mission-preview')
def mission_preview(body:Mission,request:Request):
    return perform(request,lambda session,empire,e:request.app.state.store.dispatch(session,empire,e,{**body.model_dump(mode='json'),'preview':True}),body.planet_id)


@router.post('/api/universe/mission')
def dispatch(body:Mission,request:Request):
    import math
    if any(not math.isfinite(n) or n<=0 or n>1e9 for n in body.cargo.values()):raise HTTPException(422,'Carga deve conter quantidades positivas e finitas.')
    data=body.model_dump(mode='json')
    return perform(request,lambda session,empire,e:request.app.state.store.dispatch(session,empire,e,data),body.planet_id)


class Diplomacy(BaseModel):
    target:UUID
    intent:Literal['war','propose','accept','neutral']


@router.post('/api/universe/diplomacy')
def diplomacy(body:Diplomacy,request:Request):
    return perform(request,lambda session,empire,e:request.app.state.store.diplomacy(session,empire,e,str(body.target),body.intent))


class Market(BaseModel):
    action:Literal['offer','accept','cancel']
    planet_id:UUID | None=None
    order_id:UUID | None=None
    give:str=Field(default='raw_ore',max_length=50)
    want:str=Field(default='refined_alloy',max_length=50)
    give_amount:float=Field(default=20,gt=0,le=1e8,allow_inf_nan=False)
    want_amount:float=Field(default=10,gt=0,le=1e8,allow_inf_nan=False)


@router.post('/api/universe/market')
def market(body:Market,request:Request):
    if body.action!='offer' and body.order_id is None:raise HTTPException(422,'Informe order_id.')
    return perform(request,lambda session,empire,e:request.app.state.store.market(session,empire,e,body.model_dump(mode='json')),body.planet_id)


class Recruit(BaseModel):
    planet_id:UUID | None=None
    amount:int=Field(default=10,ge=1,le=100)


@router.post('/api/universe/recruit')
def recruit(body:Recruit,request:Request):
    def command(session,empire,e):
        cap=(100+sum(e.catalog.get('districts',k).population_capacity*v for k,v in e.state.districts.items()))*(1+effect(e.catalog,e.state,'population'))
        if e.state.population_total+body.amount>cap:raise DataValidationError('Capacidade habitacional insuficiente.')
        e._pay(recruit_cost(body.amount,effect(e.catalog,e.state,'recruitment')))
        e.state.population_total+=body.amount
        return {'population':e.state.population_total}
    return perform(request,command,body.planet_id)


class DefenseBuild(BaseModel):
    planet_id: UUID | None = None
    id: str = Field(pattern=r'^[a-z][a-z0-9_]*$')
    count: int = Field(default=1,ge=1,le=50,strict=True)
    repair: UUID | None = None


@router.post('/api/universe/defense')
def defense_build(body:DefenseBuild,request:Request):
    from ..defenses import build_defense
    return perform(request,lambda session,empire,e:build_defense(e,body.id,body.count,str(body.repair) if body.repair else None),body.planet_id)


class MissileLaunch(BaseModel):
    planet_id: UUID | None = None
    target: UUID
    count: int = Field(ge=1,le=50,strict=True)
    target_type: str | None = Field(default=None,pattern=r'^[a-z][a-z0-9_]*$')


@router.post('/api/universe/missiles')
def missile_launch(body:MissileLaunch,request:Request):
    return perform(request,lambda session,empire,e:request.app.state.store.launch_missiles(session,empire,e,str(body.target),body.count,body.target_type),body.planet_id)


class ResearchPlan(BaseModel):
    planet_id: UUID | None = None
    id: str = Field(pattern=r'^[a-z][a-z0-9_]*$')
    level: int | None = Field(default=None,ge=1,le=50,strict=True)


@router.post('/api/universe/research-plan')
def research_plan(body:ResearchPlan,request:Request):
    from .research_planning import plan_research
    return perform(request,lambda session,empire,e:plan_research(e,body.id,body.level),body.planet_id)


class FleetRecall(BaseModel):
    planet_id: UUID | None = None
    fleet_id: UUID

@router.post('/api/universe/recall')
def recall(body:FleetRecall,request:Request):
    return perform(request,lambda session,empire,e:request.app.state.store.recall(session,empire,e,str(body.fleet_id)),body.planet_id)


class DefenseMode(BaseModel):
    model_config={'extra':'forbid'}
    planet_id:UUID | None=None
    unit_id:UUID
    mode:Literal['defense','interdiction']


@router.post('/api/universe/defense-mode')
def defense_mode(body:DefenseMode,request:Request):
    from ..defenses import set_platform_mode
    return perform(request,lambda session,empire,e:set_platform_mode(e,str(body.unit_id),body.mode),body.planet_id)


class StellarReserve(BaseModel):
    model_config={'extra':'forbid'}
    planet_id:UUID | None=None
    x:int=Field(ge=-100,le=100)
    y:int=Field(ge=-100,le=100)
    idempotency_key:UUID


class StellarManufacture(BaseModel):
    model_config={'extra':'forbid'}
    planet_id:UUID | None=None
    kind:Literal['containment','shielding','control','propulsion','weapons']
    idempotency_key:UUID


class StellarPhase(BaseModel):
    model_config={'extra':'forbid'}
    planet_id:UUID | None=None
    project_id:UUID
    idempotency_key:UUID


@router.get('/api/universe/stellar')
def stellar_status(request:Request,planet_id:UUID | None=None):
    from .stellar import snapshot
    return perform(request,lambda session,empire,e:snapshot(session,empire,e),planet_id)


@router.post('/api/universe/stellar/reserve')
def stellar_reserve(body:StellarReserve,request:Request):
    from .stellar import reserve
    return perform(request,lambda session,empire,e:reserve(session,empire,e,body.x,body.y,str(body.idempotency_key)),body.planet_id)


@router.post('/api/universe/stellar/module')
def stellar_manufacture(body:StellarManufacture,request:Request):
    from .stellar import manufacture
    return perform(request,lambda session,empire,e:manufacture(session,empire,e,body.kind,str(body.idempotency_key)),body.planet_id)


@router.post('/api/universe/stellar/phase')
def stellar_phase(body:StellarPhase,request:Request):
    from .stellar import start_phase
    return perform(request,lambda session,empire,e:start_phase(session,empire,e,str(body.project_id),str(body.idempotency_key)),body.planet_id)


@router.post('/api/universe/stellar/cancel')
def stellar_cancel(body:StellarPhase,request:Request):
    from .stellar import cancel_project
    return perform(request,lambda session,empire,e:cancel_project(session,empire,e,str(body.project_id),str(body.idempotency_key)),body.planet_id)


class StargraveCommand(BaseModel):
    model_config={'extra':'forbid'}
    planet_id:UUID | None=None
    unit_id:UUID
    action:Literal['move','attack','bombard','repair','cancel']
    target_stellar_id:UUID | None=None
    target_planet_id:UUID | None=None
    order_id:UUID | None=None
    idempotency_key:UUID
    doctrine:Literal['balanced','interception','rupture']='balanced'
    weapon_profile:Literal['standard','anti_shield']='standard'
    target_subsystem:Literal['containment','shielding','control','propulsion','weapons'] | None=None
    preview:bool=False


@router.post('/api/universe/stargrave')
def stargrave_command(body:StargraveCommand,request:Request):
    from .stargrave import command
    needed={'cancel':'order_id','repair':None}.get(body.action,'target_planet_id')
    if needed and getattr(body,needed) is None:raise HTTPException(422,f'Informe {needed}.')
    return perform(request,lambda session,empire,e:command(request.app.state.store,session,empire,e,body.model_dump(mode='json')),body.planet_id)


class StellarCustodyCommand(BaseModel):
    model_config={'extra':'forbid'}
    planet_id:UUID | None=None
    unit_id:UUID
    action:Literal['claim','conquer','offer','accept','cancel','rebuild','repatriate','withdraw','decommission']
    idempotency_key:UUID
    recipient_id:UUID | None=None
    operation_id:UUID | None=None
    module_ids:list[UUID]=Field(default_factory=list,max_length=5)
    ship_ids:list[str]=Field(default_factory=list,max_length=100)


@router.get('/api/universe/stellar/custody')
def stellar_custody_status(request:Request,planet_id:UUID | None=None):
    from .stellar_custody import snapshot
    return perform(request,lambda session,empire,e:snapshot(session,empire,e),planet_id)


@router.post('/api/universe/stellar/custody')
def stellar_custody_command(body:StellarCustodyCommand,request:Request):
    from .stellar_custody import command
    return perform(request,lambda session,empire,e:command(request.app.state.store,session,empire,e,body.model_dump(mode='json')),body.planet_id)
