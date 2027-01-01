import {GameShell} from './master/MasterUI';
import {ResourceHUD} from './master/ResourceHUD';
import {SidebarNavigation} from './master/SidebarNavigation';
import {ContentPages} from './ContentPages';
import {IntelligenceReport} from '../universe/IntelligenceReport';
import {BattleDetails} from '../universe/BattleDetails';
import { useContext, useEffect, useState, type ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import type { Catalog, State } from '../types/game';
import { fmt, nominalRate } from '../app/format';
import { apiRequest } from '../api/client';
import { useUniverse } from '../universe/useUniverse';
import { FirstSessionGuide, useGuide } from '../universe/FirstSessionGuide';
import { ReturnSummary } from '../universe/ReturnSummary';
import { PixelIcon, PixelTheme, type PixelIconName } from './PixelIcon';
import './pixel-command.css';
import './pixel-game.css';
import './strategy-experience.css';
import {ViewportWorkspace} from './ViewportWorkspace';
import {WorkspaceDialog} from './WorkspaceDialog';
import './viewport-workspace.css';
import './compact-workspace.css';
import './master/master-tokens.css';
import './master/master-ui.css';
import './master/master-workspaces.css';
import './master/phone.css';
// Last: its rules for phones win over the ones above.
import '../universe/session.css';
import '../universe/guide.css';
import {SessionContext} from '../universe/session';
import {CodeReminder} from '../universe/sessionCode';
import { Activities,activityJobs } from '../universe/ExperienceUI';

export const pixelDestinations: [string,string,PixelIconName][] = [
 ['/universe','Visão geral','command'],['/development','Instalações','build'],['/research','Pesquisa','research'],['/shipyard','Estaleiro','ship'],['/fleets','Frotas','ship'],['/galaxy','Galáxia','map'],['/economy','Produção','ore'],['/defenses','Defesas','shield'],['/relations','Diplomacia','people'],['/relations?tab=market','Mercado','alloy'],['/overview','Colônias','command'],
];
export function PixelShell({state,catalog,planetId,onPlanet,children}:{state:State;catalog:Catalog;planetId?:string;onPlanet?:(id:string)=>void;children:ReactNode}){
 const location=useLocation();const q=useUniverse(planetId);const tab=new URLSearchParams(location.search).get('tab');const pageTitle=location.pathname==='/relations'?(tab==='market'?'Mercado':tab==='reports'?'Registros':'Diplomacia'):pixelDestinations.find(d=>d[0]===location.pathname)?.[1]??(location.pathname==='/stellar'?'Engenharia estelar':'Planeta');
 const [operations,setOperations]=useState(false),[help,setHelp]=useState(false),[records,setRecords]=useState(false),[menu,setMenu]=useState(false),[resourcesOpen,setResourcesOpen]=useState(false);
 const [logoutError,setLogoutError]=useState('');const {askCode}=useContext(SessionContext);
 useEffect(()=>{setMenu(false);setOperations(false);setRecords(false);setResourcesOpen(false);setHelp(new URLSearchParams(location.search).get('guide')==='1');},[location.pathname,location.search,planetId]);
 const protectedUntil=q.data?.players?.find(p=>p.self)?.protected_until,guide=useGuide(state,q.data?.empire_id,protectedUntil),[quiet,setQuiet]=useState(false);
 // A new empire sees its guide without asking for it, until it is closed once.
 const manual=<section data-page-title="Manual de bordo"><h2>Manual de bordo</h2><p>Extraia recursos, processe materiais e invista em instalações, tecnologia e naves. Os estoques pertencem ao planeta selecionado. O universo continua enquanto você está offline.</p><button onClick={()=>shutHelp()}>Fechar ajuda</button></section>;
 const helping=help||guide.fresh,shutHelp=()=>{setHelp(false);if(guide.fresh)guide.choose({});};
 // Its end is seen once it is open: the button is then "Ajuda" again.
 useEffect(()=>{if(helping&&guide.ended)guide.choose({closed:true});},[helping,guide.ended]);
 // The welcome text of the server is no record.
 const notices=state.notices.filter(n=>!n.startsWith('Universo persistente:')),intelligence=q.data?.intelligence?.slice(0,3)??[],battles=q.data?.battles?.slice(0,3)??[],recordCount=notices.length+intelligence.length+battles.length;
 const resources=[...catalog.resources,...catalog.fuels].filter(r=>r.id in state.stocks);
 const linkFor=(destination:typeof pixelDestinations[number])=>{const [path,title,icon]=destination;const [pathname,search]=path.split('?');const selected=location.pathname===pathname&&(pathname!=='/relations'||(new URLSearchParams(location.search).get('tab')??'diplomacy')===(new URLSearchParams(search).get('tab')??'diplomacy'));return <Link key={path} to={path} onClick={()=>setMenu(false)} aria-current={selected?'page':undefined}><PixelIcon name={icon}/><span>{title}</span></Link>;};
 const groups=[['Visão geral','/universe'],['Planeta','/development','/economy','/defenses'],['Tecnologia','/research'],['Espaço','/shipyard','/fleets','/galaxy'],['Império','/overview','/relations','/relations?tab=market']];
 async function logout(){try{await apiRequest('/api/auth/logout',{method:'POST'});window.location.reload();}catch(e){setLogoutError(e instanceof Error?e.message:'Não foi possível sair. Tente novamente.');}}
 return <PixelTheme.Provider value={true}><GameShell><a href="#command-content" className="px-skip" onClick={e=>{e.preventDefault();document.getElementById('command-content')?.focus();}}>Ir para o conteúdo</a>
 <ResourceHUD state={state} catalog={catalog} onPlanet={onPlanet} actions={<div className="px-header-actions">{state.dev_unlock&&<button title="Somente desenvolvimento local: constrói, pesquisa e abastece tudo neste planeta" onClick={()=>void apiRequest('/api/dev/unlock',{method:'POST',body:JSON.stringify({planet_id:state.active_planet?.id??null})}).then(()=>window.location.reload())}><PixelIcon name="tools"/>Liberar tudo</button>}<button aria-expanded={records} onClick={()=>setRecords(!records)}><PixelIcon name="log"/>Registros{recordCount>0&&<b>{recordCount}</b>}</button><button className={guide.over?undefined:'guide-open'} aria-expanded={helping} onClick={()=>setHelp(!help)}><PixelIcon name="help"/>{guide.label}</button></div>} expanded={resourcesOpen} onDetails={()=>setResourcesOpen(!resourcesOpen)}/>
 {resourcesOpen&&<WorkspaceDialog title="Produção e estoques locais" onClose={()=>setResourcesOpen(false)}><ContentPages label="Recursos locais">{resources.map(r=><p key={r.id}><b>{r.name}: {fmt(state.stocks[r.id],1)}</b> · +{fmt(nominalRate(catalog,state,r.id),1)}/min nominal</p>)}<p>Taxas antes de consumo, energia e trabalhadores. Energia: {fmt(state.capacities.energy_generation)} / {fmt(state.capacities.energy_consumption)} · cobertura {fmt(state.capacities.energy_coverage*100)}%.</p><Link className="action-link" to="/economy" onClick={()=>setResourcesOpen(false)}>Consultar produção efetiva e cadeia de recursos →</Link></ContentPages></WorkspaceDialog>}
 <div className="px-layout"><SidebarNavigation state={state} name={q.data?.name??'Sincronizando…'} groups={groups} links={path=>{const d=pixelDestinations.find(d=>d[0]===path);return d?linkFor(d):null;}} menu={menu} onMenu={()=>setMenu(!menu)} onCode={askCode} onLogout={()=>void logout()} error={logoutError}/>
 <main id="command-content" tabIndex={-1} className={`px-page px-page-${location.pathname.slice(1)}`}>
 {records&&<WorkspaceDialog title="Registros recentes" onClose={()=>setRecords(false)}><section className="px-records" aria-label="Registros recentes"><ContentPages label="Registros recentes"><Link className="button" to="/relations?tab=reports" onClick={()=>setRecords(false)}>Inteligência e batalhas →</Link>{intelligence.map(r=><IntelligenceReport key={r.id} report={r} catalog={catalog}/>)}{battles.map((b,i)=><BattleDetails key={i} battle={b} catalog={catalog}/>)}<h2>Diário de comando</h2><button onClick={()=>setRecords(false)}>Fechar registros</button>{notices.length?notices.map((n,i)=><p key={i}>{n}</p>):<p>Nenhum novo registro.</p>}</ContentPages></section></WorkspaceDialog>}
 {helping&&<WorkspaceDialog title={guide.current?'Guia de primeiros passos':'Ajuda de comando'} onClose={shutHelp}><section className="px-panel px-help" data-guide aria-label="Ajuda de comando">{q.data?<FirstSessionGuide state={state} catalog={catalog} guide={{...guide,choose:choice=>{setHelp(true);guide.choose(choice);}}} protectedUntil={protectedUntil} manual={manual} onClose={shutHelp}/>:manual}</section></WorkspaceDialog>}
 {guide.ended&&!helping&&!quiet&&<div className="toast guide-end" role="status"><span>Guia concluído. Veja o que vem depois.</span><button onClick={()=>setHelp(true)}>Ver</button><button aria-label="Fechar aviso do guia" onClick={()=>setQuiet(true)}>×</button></div>}
 {q.data&&<div className="viewport-return"><ReturnSummary key={q.data.empire_id} state={state} catalog={catalog} empireId={q.data.empire_id}/></div>}
 <div className="viewport-operations"><button aria-label={`Operações · ${activityJobs(catalog,state).length} em andamento`} aria-expanded={operations} onClick={()=>setOperations(!operations)}>Operações{activityJobs(catalog,state).length>0&&<small> · {activityJobs(catalog,state).length}</small>}</button><span aria-current="page"> › {pageTitle}</span></div>{operations&&<WorkspaceDialog title="Operações em andamento" onClose={()=>setOperations(false)}><Activities state={state} catalog={catalog}/></WorkspaceDialog>}{location.pathname==='/universe'&&<CodeReminder/>}<ViewportWorkspace>{children}</ViewportWorkspace></main></div>
 {menu&&<WorkspaceDialog title="Setores do império" onClose={()=>setMenu(false)}><nav className="mobile-sector-links" aria-label="Navegação de setores"><ContentPages label="Setores do império">{groups.map(([name,...paths])=><section className="strategy-nav-group" key={name}><h2>{name}</h2>{paths.map(path=>pixelDestinations.find(d=>d[0]===path)).filter((d):d is typeof pixelDestinations[number]=>!!d).map(linkFor)}</section>)}<button onClick={askCode}><PixelIcon name="shield"/>Código de recuperação</button><button onClick={()=>void logout()}><PixelIcon name="logout"/>Sair da conta</button>{logoutError&&<p role="alert">{logoutError}</p>}</ContentPages></nav></WorkspaceDialog>}
 <nav className="px-mobile-dock" aria-label="Acesso rápido mobile">{pixelDestinations.filter(d=>['/universe','/development','/fleets','/galaxy'].includes(d[0])).map(([path,title,icon])=><NavLink key={path} to={path}><PixelIcon name={icon}/><span>{title}</span></NavLink>)}</nav>
 </GameShell></PixelTheme.Provider>;
}
