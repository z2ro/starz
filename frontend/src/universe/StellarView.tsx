import {lazy,Suspense,useEffect,useRef,useState} from 'react';
import {Link,useOutletContext,useSearchParams} from 'react-router-dom';
import {useQueryClient} from '@tanstack/react-query';
import type {ShellContext} from '../components/shell/AppShell';
import {WorkspaceHeader} from '../pixel-command/master/MasterUI';
import {ContentPages} from '../pixel-command/ContentPages';
import {Tabs} from '../components/ui/Tabs';
import {apiRequest} from '../api/client';
import {orderKey} from '../api/orderKey';
import {useUniverse} from './useUniverse';
import {useStellar,useCustody,custodyAttempts,BOMBARD_ENERGY,subsystemLabels,stellarState,operationStatusLabels,unitOperationLabels,type Subsystem,type StellarProject,type StellarUnit} from './stellar';
import {CombatSettings} from './CombatSettings';
import {confirmedSubsystems} from './IntelligenceReport';
import {spot} from './relations/relations';
import {useServerNow as useStateNow,useSingleOrder} from './experience';
import {atSpeed,cost,coverage,duration,fmt,label,remaining} from '../app/format';
import './stellar.css';
const Model=lazy(()=>import('../components/ships/ShipPreviewScene'));
const custodyLabels:Record<string,string>={claim:'Reivindicar custódia',conquer:'Conquistar custódia',offer:'Oferecer transferência',accept:'Aceitar transferência',cancel:'Cancelar operação',rebuild:'Reconstruir',repatriate:'Repatriar estrela',withdraw:'Retirar para órbita',decommission:'Selar relíquia'};
const moment=(stamp:number)=>new Date(stamp*1000).toLocaleString('pt-BR');
/** The name of an own planet, the owner and the place of another one. */
function usePlaces({state,activePlanetId}:ShellContext){
 const players=useUniverse(activePlanetId).data?.players??[];
 return (id:string)=>{const own=state.planets?.find(p=>p.id===id);if(own)return own.name;const owner=players.find(p=>p.planets.some(world=>world.id===id)),world=owner?.planets.find(p=>p.id===id);return world?`${owner!.name} · ${spot([world.x,world.y,world.index])}`:'um planeta sem dono conhecido';};
}
export function StellarView(){const context=useOutletContext<ShellContext>();return <StellarWorkspace key={context.activePlanetId} context={context}/>}
function StellarWorkspace({context}:{context:ShellContext}){
 const {state,catalog,activePlanetId,setFeedback}=context,client=useQueryClient();
 const stellar=useStellar(activePlanetId),custody=useCustody(activePlanetId),place=usePlaces(context);
 const [params,setParams]=useSearchParams(),tab=['projects','modules','units','custody'].includes(params.get('tab')??'')?params.get('tab')!:'projects';
 const [projectId,setProjectId]=useState(''),[kind,setKind]=useState<Subsystem>('containment'),[x,setX]=useState(state.system.x),[y,setY]=useState(state.system.y),[unitId,setUnitId]=useState(''),[unitArea,setUnitArea]=useState('status'),[mobileArea,setMobileArea]=useState('detail');
 // Of the orders given here, only those of the custody wait for the answer about it: that request may fail alone. They wait also when the player left that tab and came back.
 const [error,setError]=useState(''),{resting,give}=useSingleOrder(state,{also:[stellar.dataUpdatedAt,custody.dataUpdatedAt],reads:tab==='custody'?2:1,freeOnRefusal:true});
 const retry=useRef<{body:string;key:string}|undefined>(undefined),last=useRef<{path:string;at:number}|undefined>(undefined);
 const data=stellar.data,project=data?.projects.find(p=>p.id===projectId)??data?.projects[0];
 const units=custody.data?.units??data?.units??[],unit=units.find(u=>u.id===unitId)??units[0];
 async function refresh(){await Promise.all(['stellar','stellar-custody','universe','state','galaxy'].map(key=>client.invalidateQueries({queryKey:[key]})));}
 function order(path:string,body:Record<string,unknown>){
  // The text of a refusal moves another order under the pointer: the second click of a double click must not give that one.
  const at=performance.now();if(resting||last.current&&last.current.path!==path&&at-last.current.at<700)return;
  last.current={path,at};setError('');const payload={planet_id:activePlanetId,...body},signature=JSON.stringify({path,...payload});
  if(retry.current?.body!==signature)retry.current={body:signature,key:orderKey()};
  const idempotency_key=retry.current.key;
  void give(async()=>{
   try{await apiRequest('/api/universe/'+path,{method:'POST',body:JSON.stringify({...payload,idempotency_key})});}catch(e){setError((e as Error).message);throw e;}
   retry.current=undefined;void refresh();setFeedback({kind:'success',message:'Ordem estelar aceita. O estado e os requisitos são confirmados pelo servidor.'});
  });
 }
 const several=data?.multiple_star_systems?.find(system=>system.x===x&&system.y===y);
 const moduleReady=data?.modules.filter(m=>m.status==='ready'&&m.current_planet_id===activePlanetId)??[];
 /** What `manufacture` in starz/persistent/stellar.py divides the work of a module by. */
 const industry=state.capacities.industrial_capacity*coverage(state);
 /** The module that the phase uses leaves the delivered ones when the phase begins. */
 const manifest=(of:StellarProject,phase:{phase:number;module_kind:Subsystem})=>{
  if(phase.phase<=of.completed_phases)return 'Módulo integrado.';
  if(phase.phase===of.active_phase?.phase)return 'Módulo entregue, em integração.';
  const count=data!.modules.filter(m=>m.project_id===of.id&&m.kind===phase.module_kind&&m.status==='delivered').length;
  return `Manifesto: ${count} ${count===1?'módulo entregue':'módulos entregues'} · ${duration(atSpeed(data!.phase_seconds,state.speed))} por fase.`;
 };
 const site=(id:string|null|undefined)=>{const of=data?.projects.find(p=>p.id===id);return of&&`${of.x}:${of.y}`;};
 /** Where a unit stands: one that never moved is still at its project. */
 const orbit=(u:StellarUnit)=>u.location_status==='UNKNOWN'?'local não conhecido':u.planet_id?`órbita de ${place(u.planet_id)}`:u.state==='transit'?'em viagem':site(u.project_id)?`sistema ${site(u.project_id)}, longe dos planetas`:'longe dos planetas';
 /** Why `cancel_project` in starz/persistent/stellar.py refuses this project now. */
 const keeps=(of:StellarProject)=>of.status==='building'?'Não pode mais ser cancelado: uma fase já começou.':of.status==='reserved'&&(Object.keys(of.stocks).length||data!.modules.some(m=>m.project_id===of.id))?'Não pode ser cancelado: já tem carga ou módulos, entregues ou a caminho.':undefined;
 // Unidades reads the answer about the custody too, once there is one; without it the units come with the projects.
 const alert=error||stellar.error?.message||(tab==='custody'||tab==='units'&&custody.data?custody.error?.message:undefined);
 return <div className="universe-command stellar-command" data-stellar-panel={mobileArea}><header><span className="eyebrow">ESPAÇO / ENGENHARIA ESTELAR</span><WorkspaceHeader as="div" title="Engenharia estelar" icon="ship"/><p>Projetos, módulos físicos e unidades excepcionais · <Link to='/research?tech=stellar_extraction'>Pesquisa</Link> · <Link to='/shipyard'>Estaleiro</Link></p></header>
 <div className='stellar-primary-nav'><Tabs label='Engenharia estelar' value={tab} onChange={value=>{setParams({tab:value});setMobileArea('detail');setError('');}} items={[{id:'projects',label:'Projetos'},{id:'modules',label:'Módulos'},{id:'units',label:'Unidades'},{id:'custody',label:'Custódia'}]}/><button className='stellar-mobile-toggle' aria-label={mobileArea==='detail'?'Mostrar seleção de engenharia estelar':'Mostrar detalhes de engenharia estelar'} onClick={()=>setMobileArea(mobileArea==='detail'?'selection':'detail')}>{mobileArea==='detail'?'Lista':'Detalhes'}</button></div>
 {alert&&<p role='alert'>{alert}</p>}
 {!data?<p role='status'>Carregando projetos estelares…</p>:<>
 {tab==='projects'&&<div className='stellar-workspace'><section className='stellar-roster'><h2>Projetos próprios</h2><ContentPages label='Projetos estelares' resetKey={project?.id}>{data.projects.map(p=><button key={p.id} aria-pressed={p.id===project?.id} onClick={()=>{setProjectId(p.id);setMobileArea('detail');}}>{p.x}:{p.y} · {stellarState(p.status)} · {p.completed_phases}/5</button>)}{!data.projects.length&&<p>Nenhum projeto reservado.</p>}<button onClick={()=>{setProjectId('reserve');setMobileArea('detail');}}>Novo projeto estelar</button></ContentPages></section>
 <section className='stellar-detail'><h2>{project&&projectId!=='reserve'?`Projeto ${project.x}:${project.y}`:'Preparar projeto'}</h2><ContentPages label={projectId!=='reserve'&&project?'Fases do projeto':'Reserva de estrela'} resetKey={projectId==='reserve'?projectId:project?.id}>{projectId!=='reserve'&&project?<><p>{stellarState(project.status)} · {project.completed_phases}/5 fases · estrela {project.star_present?'presente':'ausente na origem'}.</p>{project.active_phase&&<p>Fase {project.active_phase.phase} em andamento{typeof project.active_phase.complete_at==='number'&&Number.isFinite(project.active_phase.complete_at)?` · ${remaining(project.active_phase.complete_at,state.observed_at)}`:''}.</p>}{data.phases.map(phase=><section key={phase.phase}><h3>Fase {phase.phase} · {subsystemLabels[phase.module_kind]}</h3><p>{phase.phase<=project.completed_phases?'Concluída':phase.phase===project.active_phase?.phase?'Em andamento':phase.phase===project.completed_phases+1?'Próxima etapa':'Etapa posterior'} · {phase.research.map(id=>label(catalog,id)).join(' · ')}.</p><p>{manifest(project,phase)}</p></section>)}<section className='build-review'><p>Estoque físico no projeto: {Object.keys(project.stocks).length?cost(catalog,project.stocks):'vazio'}. A próxima fase exige módulos e suprimentos entregues.</p><Link to={`/fleets?plan=1&mission=STELLAR_DELIVERY&stellar_project_id=${project.id}&x=${project.x}&y=${project.y}`}>Preparar entrega com frota real →</Link><button disabled={resting||!!project.active_phase||!['reserved','building'].includes(project.status)} onClick={()=>order('stellar/phase',{project_id:project.id})}>Iniciar próxima fase</button>{keeps(project)?<p>{keeps(project)}</p>:<button disabled={resting||project.status!=='reserved'} onClick={()=>order('stellar/cancel',{project_id:project.id})}>Cancelar projeto</button>}</section></>:<><h3>Reservar estrela conhecida</h3><p>Destino descoberto, desabitado, não natal e de estrela única. O servidor confirma elegibilidade e exclusividade.</p><label>Coordenada X<input type='number' min={-100} max={100} value={x} onChange={e=>setX(Number(e.target.value))}/></label><label>Coordenada Y<input type='number' min={-100} max={100} value={y} onChange={e=>setY(Number(e.target.value))}/></label>{several&&<p role='status' className='stellar-blocked'>O sistema {x}:{y} tem {several.stars} estrelas e não pode ser capturado: a captura exige uma estrela única.</p>}<button disabled={resting||!!several||!Number.isInteger(x)||!Number.isInteger(y)||Math.abs(x)>100||Math.abs(y)>100||!((state.empire_levels?.stellar_extraction??0)>=1)||!((state.empire_levels?.megastructure_engineering??0)>=1)} onClick={()=>order('stellar/reserve',{x,y})}>Reservar estrela</button></>}</ContentPages></section></div>}
 {tab==='modules'&&<div className='stellar-workspace'><section className='stellar-roster'><h2>Inventário físico · {data.modules.length}</h2><ContentPages label='Inventário de módulos'>{data.modules.map(m=><p key={m.id}><b>{subsystemLabels[m.kind]}</b> · {m.id.slice(0,8)} · {stellarState(m.status)}<br/>{m.current_planet_id?place(m.current_planet_id):m.fleet_id?'Em transporte':site(m.project_id)?`No projeto ${site(m.project_id)}`:'Integrado'}{m.fleet_id&&` · frota ${m.fleet_id.slice(0,8)}`}{m.status==='manufacturing'&&typeof m.complete_at==='number'&&Number.isFinite(m.complete_at)&&<small>Fabricação · {remaining(m.complete_at,state.observed_at)}</small>}</p>)}{!data.modules.length&&<p>Nenhum módulo fabricado.</p>}</ContentPages></section><section className='stellar-detail'><h2>Fabricação local</h2><ContentPages label='Fabricação de módulo'><p>Origem: {state.system.planet.name}. Cada módulo ocupa {data.module_cargo} de carga.</p><label>Tipo de módulo<select value={kind} onChange={e=>setKind(e.target.value as Subsystem)}>{Object.entries(subsystemLabels).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label><section className='build-review'><p>Custo local: {cost(catalog,data.module_cost)} · {industry>=1?`Fabricação: ${duration(atSpeed(data.module_work/industry,state.speed))} com a indústria deste planeta`:'A indústria deste planeta está parada ou não existe: ele não pode fabricar'}.</p><button disabled={resting||!((state.empire_levels?.precision_manufacturing??0)>=1)} onClick={()=>order('stellar/module',{kind})}>Fabricar módulo</button></section><p>{moduleReady.length} módulos prontos neste planeta.</p><Link className='action-link' to='/fleets?plan=1&mission=STELLAR_DELIVERY'>Entregar ao projeto →</Link><Link className='action-link' to='/fleets?plan=1&mission=TRANSPORT'>Transferir para colônia própria →</Link></ContentPages></section></div>}
 {tab==='units'&&<div className='stellar-unit-workspace'><section className='stellar-roster'><h2>Unidades conhecidas</h2><ContentPages label='Unidades estelares' resetKey={unit?.id}>{units.map(u=><button key={u.id} aria-pressed={unit?.id===u.id} onClick={()=>{setUnitId(u.id);setMobileArea('detail');}}>{u.id.slice(0,8)} · {stellarState(u.state)} · {orbit(u)}</button>)}{!units.length&&<p>Nenhuma unidade comissionada.</p>}</ContentPages></section><section className='stellar-detail'><Tabs label='Unidade estelar' value={unitArea} onChange={setUnitArea} items={[{id:'status',label:'Estado'},{id:'model',label:'Modelo'},{id:'orders',label:'Operação'}]}/>{unitArea==='model'?<div className='stellar-model'><Suspense fallback={<p>Carregando modelo aprovado…</p>}><Model design='stargrave'/></Suspense><small>Modelo de inspeção · sem escala física de gameplay.</small></div>:unitArea==='orders'?unit?<UnitOrders key={unit.id} unit={unit} answeredAt={custody.data?.units?custody.dataUpdatedAt:stellar.dataUpdatedAt} context={context} refresh={refresh}/>:<p>Selecione uma unidade.</p>:<ContentPages label='Estado da unidade'>{unit?<><p>{stellarState(unit.state)} · {orbit(unit)}.</p>{unit.payload&&<><p>Casco {fmt(unit.payload.hp)} · escudos {fmt(unit.payload.shield)} · energia {unit.payload.energy===undefined?'não informada':fmt(unit.payload.energy)}.</p>{Object.entries(unit.payload.subsystems).map(([id,hp])=><p key={id}>{subsystemLabels[id as Subsystem]} · integridade {fmt(hp)}</p>)}{unit.payload.active_order_id&&<p>Operação em andamento · {unitOperationLabels[unit.payload.active_action??'']??'não informada'}.</p>}</>}</>:<p>Nenhuma unidade disponível.</p>}</ContentPages>}</section></div>}
 {tab==='custody'&&<div className='stellar-workspace'><section className='stellar-roster'><h2>Núcleos e operações</h2><ContentPages label='Núcleos sob observação' resetKey={unit?.id}>{custody.data?.units.map(u=><button key={u.id} aria-pressed={u.id===unit?.id} onClick={()=>{setUnitId(u.id);setMobileArea('detail');}}>{u.id.slice(0,8)} · {stellarState(u.state)} · {orbit(u)}</button>)}{!custody.data?.units.length&&<p>Nenhum núcleo visível sob propriedade ou custódia.</p>}{custody.data?.operations.map(op=><p key={op.operation_id}>{custodyLabels[op.kind]??op.kind} · {operationStatusLabels[op.status]??'Estado não informado'}{op.held_reason&&' · Transporte retido; regularize âncora e tente cancelar/retornar novamente.'}{op.fleet_id&&` · frota ${op.fleet_id.slice(0,8)}`}{op.complete_at?` · ${remaining(op.complete_at)}`:''}</p>)}</ContentPages></section><section className='stellar-detail'>{unit?<CustodyControls key={unit.id} unit={unit} context={context} resting={resting} order={order} modules={moduleReady} operations={custody.data?.operations??[]}/>:<p>Selecione um núcleo.</p>}</section></div>}
 </>}
 </div>;
}
/** The time of the server now: what it was in the answer, plus what has passed here since. The clock of the player may be wrong. */
function useServerNow(running:boolean,then?:number,answeredAt?:number){
 const [,tick]=useState(0);
 useEffect(()=>{if(!running)return;const timer=window.setInterval(()=>tick(n=>n+1),1000);return()=>window.clearInterval(timer);},[running]);
 return Date.now()/1000+(then&&answeredAt?then-answeredAt/1000:0);
}
/** On a small phone two buttons go one under the other before a word of them breaks. */
const wholeWords={overflowWrap:'normal',paddingInline:8} as const;
function UnitOrders({unit,answeredAt,context,refresh}:{unit:StellarUnit;answeredAt?:number;context:ShellContext;refresh:()=>Promise<void>}){
 const {activePlanetId,state,setFeedback}=context,universe=useUniverse(activePlanetId),stellar=useStellar(activePlanetId),place=usePlaces(context);
 const repair=unit.repair,running=repair?.order_id!==undefined?repair:undefined,offer=repair?.order_id===undefined?repair:undefined,atHome=!!state.planets?.some(p=>p.id===unit.planet_id);
 const [action,setAction]=useState(running||offer&&(atHome&&Object.values(offer.cost).some(n=>n>0)||unit.state==='incapacitated')?'repair':'move'),[target,setTarget]=useState(''),[targetUnit,setTargetUnit]=useState(''),[subsystem,setSubsystem]=useState(''),[combat,setCombat]=useState({doctrine:'balanced',weapon_profile:'standard'}),[pending,setPending]=useState(false),[error,setError]=useState('');
 // What a unit may do comes from the answer about the unit and from the state.
 const {resting,give}=useSingleOrder(state,{also:[answeredAt],freeOnRefusal:true});
 const [quote,setQuote]=useState<{arrival_at:number;energy_cost:number;departure_at:number}>();
 const aimOptions=confirmedSubsystems(universe.data?.intelligence??[],targetUnit,target,state.observed_at??Date.now()/1000);
 useEffect(()=>{if(subsystem&&(!(state.empire_levels?.containment_warfare??0)||!aimOptions.includes(subsystem as Subsystem)))setSubsystem('');},[subsystem,aimOptions.join(','),state.empire_levels?.containment_warfare]);
 const intent=JSON.stringify({planet_id:activePlanetId,unit_id:unit.id,action,target_planet_id:target,...(action==='attack'?{...combat,...(targetUnit?{target_stellar_id:targetUnit}:{}),...(subsystem?{target_subsystem:subsystem}:{})}:{})});
 const latest=useRef(intent);latest.current=intent;const retry=useRef<{intent:string;answeredAt?:number;key:string}|undefined>(undefined);
 const [quotedIntent,setQuotedIntent]=useState('');
 useEffect(()=>{setQuote(undefined);setQuotedIntent('');},[intent]);
 function send(preview:boolean){
  // Without an answer to the order the repeat is the same order only until the next answer about the unit: one that began may have ended, or have been cancelled, since.
  setError('');if(retry.current?.intent!==intent||retry.current.answeredAt!==answeredAt)retry.current={intent,answeredAt,key:orderKey()};
  return apiRequest<NonNullable<typeof quote>>('/api/universe/stargrave',{method:'POST',body:JSON.stringify({...JSON.parse(intent),idempotency_key:retry.current.key,preview})});
 }
 async function calculate(){
  if(pending||resting)return;setPending(true);const sent=intent;
  try{const result=await send(true);if(latest.current===sent){setQuote(result);setQuotedIntent(sent);}}
  catch(e){if(latest.current===sent)setError((e as Error).message);}finally{setPending(false);}
 }
 function confirm(){
  if(pending||resting)return;const sent=intent;
  void give(async()=>{
   try{await send(false);}catch(e){if(latest.current===sent)setError((e as Error).message);throw e;}
   if(retry.current?.intent===sent)retry.current=undefined;
   setQuote(undefined);setQuotedIntent('');void refresh();setFeedback({kind:'success',message:'Operação estelar aceita.'});
  });
 }
 const bombardment=unit.cancellable,ends=bombardment?.until??running?.until,left=(ends??0)-useServerNow(!!ends,unit.payload?.energy_at,answeredAt);
 // The server settles what is due before it answers: an operation that is still there after its end was set aside by an error, and only its cancellation frees the unit.
 const stuck=ends!==undefined&&(unit.payload?.energy_at??-Infinity)>=ends;
 const [asking,setAsking]=useState(''),askedAt=useRef(-Infinity),cancelKey=useRef<{order:string;key:string}|undefined>(undefined),repairKey=useRef<{answeredAt?:number;key:string}|undefined>(undefined);
 function command(body:Record<string,unknown>,done:string,after?:()=>void){
  void give(async()=>{
   try{await apiRequest('/api/universe/stargrave',{method:'POST',body:JSON.stringify({planet_id:activePlanetId,unit_id:unit.id,...body})});setFeedback({kind:'success',message:done});after?.();}
   // The answer changes what this screen shows, and on a low phone the text may end on another page: the notice stays in view.
   catch(e){setError((e as Error).message);setFeedback({kind:'error',message:(e as Error).message});throw e;}finally{setAsking('');void refresh();}
  });
 }
 function cancel(order_id:string,done:string){
  // "Confirmar" may stand where the button that asks was: the second click of a double click confirms nothing.
  if(resting||performance.now()-askedAt.current<700)return;setError('');
  // The key stays with the order: a repeated click gets the same answer.
  if(cancelKey.current?.order!==order_id)cancelKey.current={order:order_id,key:orderKey()};
  command({action:'cancel',order_id,idempotency_key:cancelKey.current.key},done);
 }
 function startRepair(){
  if(resting)return;setError('');
  // Without an answer to the order the repeat is the same repair only until the next answer about the unit: a repair that began may have ended since.
  if(!repairKey.current||repairKey.current.answeredAt!==answeredAt)repairKey.current={answeredAt,key:orderKey()};
  command({action:'repair',idempotency_key:repairKey.current.key},'Conserto iniciado.',()=>{repairKey.current=undefined;});
 }
 const ask=(order_id:string,text:string,question:string,warning:string,done:string)=>asking===order_id?<div className='stellar-ask' role='group' aria-label={question}><p>{warning}</p><button disabled={resting} onClick={()=>cancel(order_id,done)}>Confirmar</button><button disabled={resting} onClick={()=>setAsking('')}>Voltar</button></div>:<button disabled={resting} onClick={()=>{setError('');askedAt.current=performance.now();setAsking(order_id);}}>{text}</button>;
 const available=unit.roles?.operational_owner===true&&['operational','damaged'].includes(unit.state)&&!!unit.payload&&(!unit.payload.active_order_id||!!running&&action==='move');
 const targets=universe.data?.players.flatMap(p=>p.planets.map(world=>({...world,name:p.name,self:p.self})))??[];
 if(bombardment)return <ContentPages key='bombardment' label='Operação da unidade'><section className='build-review stellar-bombardment'><h3>Bombardeio em preparação: {place(bombardment.target_planet_id)}</h3>
 {left>0?<p>Pode ser cancelado até {moment(bombardment.until)} · faltam {duration(left)}.</p>:<p>{stuck?'A preparação terminou, mas um erro impediu o bombardeio. Cancele-o para liberar a unidade, ou avise o administrador.':'A preparação terminou. Aguarde o resultado.'}</p>}{error&&<p role='alert'>{error}</p>}
 {(left>0||stuck)&&ask(bombardment.order_id,'Cancelar bombardeio','Confirmar cancelamento do bombardeio',`Cancelar agora? Os ${fmt(BOMBARD_ENERGY)} de energia não voltam.`,'Bombardeio cancelado. A energia gasta não volta.')}</section></ContentPages>;
 const operations=<label key='operation'>Operação<select value={action} onChange={e=>{setAction(e.target.value);setTarget('');setTargetUnit('');setSubsystem('');setError('');setAsking('');}}>{repair&&<option value='repair'>{running?'Conserto em andamento':'Consertar'}</option>}<option value='move'>Mover para planeta próprio</option><option value='attack' disabled={!!running}>Ataque orbital</option><option value='bombard' disabled={!!running}>Preparar bombardeio</option></select></label>;
 if(action==='repair'&&repair){
  const now=unit.payload!,back=[['Casco',now.hp,repair.full.hp],['Escudos',now.shield,repair.full.shield],...Object.entries(now.subsystems).map(([id,hp])=>[subsystemLabels[id as Subsystem],hp,repair.full.subsystem] as const)].filter((part):part is [string,number,number]=>Number(part[1])<Number(part[2]));
  const restores=back.length>0&&<p key='restores'>{running?'Volta no fim':'Restaura no fim'}: {back.map(([name,hp,full])=>`${name} ${fmt(Math.floor(hp))} → ${fmt(full)}`).join(' · ')}.</p>;
  const returned=running&&Object.fromEntries(Object.entries(running.cost).map(([id,n])=>[id,Math.round(n*Math.min(1,Math.max(0,left/(running.until-running.started_at))))]));
  return <><ContentPages key={running?'repairing':'repair'} label='Operação da unidade' resetKey={error}>{!!error&&<p role='alert'>{error}</p>}{operations}
  {running?<><p key='ends'>{left>0?<>Conserto em {place(running.planet_id)} termina em {moment(running.until)} · faltam {duration(left)}.</>:stuck?'O tempo do conserto terminou, mas um erro impediu a conclusão. Cancele-o para liberar a unidade, sem nada de volta, ou avise o administrador.':'O conserto terminou. Aguarde o resultado.'}</p>{restores}<p key='rule'>Uma batalha ou uma viagem encerra o conserto: nada é restaurado, e volta a parte do preço do tempo que faltava.</p></>
  :<>{offer?.reason&&<p key='reason' className='stellar-blocked'>{offer.reason}</p>}{restores&&<><p key='price'>Preço: {cost(context.catalog,repair.cost)}{atHome&&`, do estoque de ${place(unit.planet_id!)}`}. Tempo: {duration(offer!.seconds)}.</p>{restores}<p key='rule'>Durante o conserto a unidade se defende, mas não ataca nem bombardeia. Uma batalha ou uma viagem o encerra: nada é restaurado, e volta a parte do preço do tempo que faltava.</p></>}</>}
  </ContentPages><div className='stellar-confirm stellar-repair'>{running?(left>0||stuck)&&ask(running.order_id,'Cancelar conserto','Confirmar cancelamento do conserto',`Cancelar agora? Nada é restaurado. Volta: ${Object.values(returned!).some(n=>n>0)?cost(context.catalog,returned!):'nada'}.`,stuck?'Conserto cancelado. Nada voltou ao estoque.':'Conserto cancelado. A parte do tempo que faltava voltou ao estoque.'):<button disabled={resting||!!offer?.reason} onClick={startRepair}>Consertar</button>}</div></>;
 }
 const result=quote&&quotedIntent===intent,there=action==='move'&&!!target&&target===unit.planet_id;
 // The reason takes the place of a text that is there: one more part would turn the page on a phone. What the calculation says comes first, and both orders stand under the pages: they are in view together.
 return <><ContentPages key='order' label='Operação da unidade' resetKey={`${error}:${result?quote.arrival_at:''}`}>{!!error&&<p role='alert'>{error}</p>}{result&&<p role='status'>Energia {fmt(quote.energy_cost)} · chegada/conclusão {moment(quote.arrival_at)}. {action==='bombard'&&'Você pode cancelar a preparação até a conclusão, e a paz a encerra; a energia não volta. A superioridade orbital será verificada de novo na conclusão.'}{running&&'A partida encerra o conserto: nada é restaurado, e volta a parte do preço do tempo que faltava.'}</p>}<p>Estado: {stellarState(unit.state)}. {there?<strong role='status'>A Stargrave já está neste planeta. Escolha outro destino.</strong>:'O cálculo confirma energia, pesquisa, propriedade, guerra e capacidade dos subsistemas.'}</p>{operations}<label>Planeta de destino<select value={target} onChange={e=>{setTarget(e.target.value);setTargetUnit('');setSubsystem('');}}><option value=''>Selecione a âncora planetária</option>{targets.filter(p=>action!=='move'||p.self).map(p=><option key={p.id} value={p.id}>{p.self?`${place(p.id)} · ${spot([p.x,p.y,p.index])}`:place(p.id)}</option>)}</select></label>
 {action==='attack'&&<><CombatSettings levels={state.empire_levels??{}} value={combat} onChange={setCombat}/><label>Unidade alvo<select value={targetUnit} onChange={e=>{setTargetUnit(e.target.value);setSubsystem('');}}><option value=''>Forças do planeta</option>{stellar.data?.contacts?.filter(u=>u.planet_id===target).map(u=><option key={u.id} value={u.id}>{u.id.slice(0,8)} · {stellarState(u.state)}</option>)}</select></label><label>Mira<select value={subsystem} onChange={e=>setSubsystem(e.target.value)}><option value=''>Ataque convencional</option>{confirmedSubsystems(universe.data?.intelligence??[],targetUnit,target,state.observed_at??Date.now()/1000).map(id=><option key={id} value={id} disabled={!((state.empire_levels?.containment_warfare??0)>=1)}>{subsystemLabels[id]}</option>)}</select></label></>}
 </ContentPages><div className='stellar-confirm' style={{flexWrap:'wrap'}}><button aria-label='Calcular operação estelar' style={wholeWords} disabled={pending||resting||!target||there||!available} onClick={()=>void calculate()}>Calcular</button><button aria-label='Confirmar operação estelar' style={wholeWords} disabled={pending||resting||!result||!available} onClick={confirm}>Confirmar</button></div></>;
}
function CustodyControls({unit,context,resting,order,modules,operations}:{unit:StellarUnit;context:ShellContext;resting:boolean;order:(path:string,body:Record<string,unknown>)=>void;modules:import('./stellar').StellarModule[];operations:import('./stellar').CustodyOperation[]}){
 const universe=useUniverse(context.activePlanetId),place=usePlaces(context),[step,setStep]=useState('action'),[action,setAction]=useState(''),[recipient,setRecipient]=useState(''),[operation,setOperation]=useState(''),[moduleIds,setModuleIds]=useState<string[]>([]),[shipIds,setShipIds]=useState<string[]>([]);
 const allowed=custodyAttempts(unit,operations,universe.data?.empire_id??''),selected=allowed.includes(action)?action:allowed[0]??'';
 const manifest=['rebuild','repatriate','withdraw'].includes(selected),needsFleet=['repatriate','withdraw'].includes(selected);
 const readyShips=context.state.ships.filter(s=>s.ready_at<=(context.state.observed_at??0)&&!context.state.fleets.some(f=>f.status==='TRANSIT'&&f.ship_ids.includes(s.id)));
 const activeOperations=operations.filter(o=>o.unit_id===unit.id&&['pending','offered','working','transit','returning'].includes(o.status)&&(selected==='accept'?o.kind==='offer'&&o.recipient_id===universe.data?.empire_id:o.actor_id===universe.data?.empire_id));
 // `_stable` in starz/persistent/stellar_custody.py refuses these two until then.
 const now=useStateNow(context.state,!!unit.stable_at),unstable=['claim','conquer'].includes(selected)&&!!unit.stable_at&&now<unit.stable_at,waits=unstable&&<p role='status' className='stellar-blocked'>Núcleo em estabilização até {moment(unit.stable_at!)}.</p>;
 return <><h2>Núcleo {unit.id.slice(0,8)} · {stellarState(unit.state)}</h2><Tabs label='Etapas de custódia' value={step} onChange={setStep} items={[{id:'action',label:'Ação'},...(manifest?[{id:'modules',label:`Módulos (${moduleIds.length})`}]:[]),...(needsFleet?[{id:'fleet',label:`Frota (${shipIds.length})`}]:[]),{id:'confirm',label:'Revisão'}]}/>
 <ContentPages label='Preparação de custódia' resetKey={step}>
 {step==='action'&&<><p>{unit.location_status==='UNKNOWN'?'Local não conhecido':unit.planet_id?`Órbita de ${place(unit.planet_id)}`:'Sem órbita'} · custódia {unit.roles?.custodian?'própria':unit.custodian_empire_id?universe.data?.players.find(p=>p.id===unit.custodian_empire_id)?.name??'de outro império':'não confirmada'}.</p>{waits}{!allowed.length?<p>Nenhuma tentativa contextual disponível para seu papel e este estado.</p>:<label>Ação de custódia<select value={selected} onChange={e=>{setAction(e.target.value);setModuleIds([]);setShipIds([]);setOperation('');}}>{allowed.map(id=><option key={id} value={id}>{custodyLabels[id]}</option>)}</select></label>}{selected==='offer'&&<label>Destinatário<select value={recipient} onChange={e=>setRecipient(e.target.value)}><option value=''>Selecione um império</option>{universe.data?.players.filter(p=>!p.self).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}{['accept','cancel'].includes(selected)&&<label>Operação<select value={operation} onChange={e=>setOperation(e.target.value)}><option value=''>Selecione uma operação</option>{activeOperations.map(o=><option key={o.operation_id} value={o.operation_id}>{custodyLabels[o.kind]??o.kind} · {operationStatusLabels[o.status]??'Estado não informado'}</option>)}</select></label>}<p>Tentativa contextual: o servidor valida ciência, presença, diplomacia e estabilização antes de aceitar.</p></>}
 {step==='modules'&&manifest&&<><p>Módulos prontos no planeta selecionado. Reconstrução usa cinco tipos; transporte do núcleo usa Propulsão.</p>{modules.map(m=><label key={m.id}><input type='checkbox' checked={moduleIds.includes(m.id)} disabled={!moduleIds.includes(m.id)&&moduleIds.length>=5} onChange={e=>setModuleIds(e.target.checked?[...moduleIds,m.id]:moduleIds.filter(id=>id!==m.id))}/>{subsystemLabels[m.kind]} · {m.id.slice(0,8)}</label>)}{!modules.length&&<p>Nenhum módulo pronto neste planeta.</p>}</>}
 {step==='fleet'&&needsFleet&&<><p>Selecione naves reais de apoio. O servidor confirma localização, capacidade e combustível.</p>{readyShips.map(s=><label key={s.id}><input type='checkbox' checked={shipIds.includes(s.id)} disabled={!shipIds.includes(s.id)&&shipIds.length>=100} onChange={e=>setShipIds(e.target.checked?[...shipIds,s.id]:shipIds.filter(id=>id!==s.id))}/>{label(context.catalog,s.hull_id)} · {s.id.slice(0,8)}</label>)}{!readyShips.length&&<p>Nenhuma nave pronta.</p>}</>}
 {step==='confirm'&&<>{waits}<p>{selected?custodyLabels[selected]:'Nenhuma ação disponível'} · núcleo {unit.id.slice(0,8)}.</p>{recipient&&selected==='offer'&&<p>Destinatário: {universe.data?.players.find(p=>p.id===recipient)?.name??recipient.slice(0,8)}.</p>}{operation&&['accept','cancel'].includes(selected)&&<p>Operação {operation.slice(0,8)}.</p>}{manifest&&moduleIds.map(id=><p key={id}>Módulo {(modules.find(m=>m.id===id)?subsystemLabels[modules.find(m=>m.id===id)!.kind]:'indisponível')} · {id.slice(0,8)}</p>)}{needsFleet&&<p>{shipIds.length} naves selecionadas para transporte real.</p>}<p>Custos, pesquisa e presença serão validados pelo servidor. Repatriação transporta a estrela à origem. Relíquia encerra o vínculo militar.</p></>}
 </ContentPages><div className='stellar-confirm'><small>{manifest?`${moduleIds.length}/5 módulos · `:''}{needsFleet?`${shipIds.length}/100 naves · `:''}{!manifest&&(selected?custodyLabels[selected]:'Sem ação contextual')}</small>{step!=='confirm'?<button disabled={!selected} onClick={()=>setStep('confirm')}>Revisar custódia</button>:<button aria-label={`Confirmar ${custodyLabels[selected]?.toLowerCase()??'custódia'}`} disabled={resting||unstable||!selected||selected==='offer'&&!recipient||['accept','cancel'].includes(selected)&&!activeOperations.some(o=>o.operation_id===operation)} onClick={()=>order('stellar/custody',{unit_id:unit.id,action:selected,...(selected==='offer'?{recipient_id:recipient}:{}),...(['accept','cancel'].includes(selected)?{operation_id:operation}:{}),module_ids:manifest?moduleIds:[],ship_ids:needsFleet?shipIds:[]})}>Confirmar custódia</button>}</div></>;
}
