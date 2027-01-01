import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter,Outlet,Route,Routes} from 'react-router-dom';
import {PixelShell} from '../frontend/src/pixel-command/PixelShell';
import {Costs} from '../frontend/src/universe/ExperienceUI';
import {OperationsView} from '../frontend/src/universe/OperationsView';
import {ReturnSummary} from '../frontend/src/universe/ReturnSummary';
import {SpatialGalaxyMap} from '../frontend/src/galaxy/SpatialGalaxyMap';
import {changesSince,doneByServer,missingText,timeToPay,visitSnapshot} from '../frontend/src/universe/experience';
import {stamp} from '../frontend/src/universe/relations/relations';
import type {Catalog,Fleet,GalaxySystem,Ship,State} from '../frontend/src/types/game';
import {planetSnapshot} from './fixtures/planetIntegration';
import rawCatalog from './fixtures/fleet-api-catalog.json';
import forecast from './fixtures/production-forecast.json';
const catalog=rawCatalog as unknown as Catalog,NOW=1_800_000_000;
const server=vi.hoisted(()=>({universe:{} as Record<string,unknown>,answer:vi.fn()}));
vi.mock('../frontend/src/universe/useUniverse',()=>({useUniverse:()=>({data:server.universe})}));
vi.mock('@tanstack/react-query',()=>({useQuery:()=>({data:server.universe}),useQueryClient:()=>({invalidateQueries:vi.fn()})}));
vi.mock('../frontend/src/api/client',()=>({apiRequest:(...all:unknown[])=>server.answer(...all)}));
vi.mock('../frontend/src/universe/stellar',async original=>({...await original<object>(),useStellar:()=>({data:undefined})}));
beforeEach(()=>{vi.useFakeTimers();server.universe={empire_id:'new-empire',name:'Nova',players:[{id:'new-empire',self:true,name:'Nova',planets:[],protected_until:NOW+604800}],missions:[],fleet_limit:2};server.answer.mockReset();});
afterEach(()=>{cleanup();localStorage.clear();sessionStorage.clear();vi.restoreAllMocks();vi.useRealTimers();});

/** What tests/test_first_session.py proves of a new empire. */
function newEmpire(change:Partial<State>={}):State{
 const s=planetSnapshot();return {...s,observed_at:NOW,surveyed_systems:1,ships:[],fleets:[],construction:[],empire_levels:{orbital_engineering:1},planets:[{...s.planets![0],home:true}],districts:{processor:1,ore_extractor:1,orbital_shipyard:1},notices:['Universo persistente: a produção, pesquisa e frotas continuam enquanto você está offline.'],...change};
}
const horizon=(ready_at=NOW-1,id='horizon'):Ship=>({id,hull_id:'scout_hull',propulsion_id:'chemical_drive',fuel_id:'ion_fuel',crew:3,mass:10,ready_at});
const flight=(operation:string,change:Partial<Fleet>={}):Fleet=>({...planetSnapshot().fleets[0],id:'flight',ship_ids:['horizon'],operation,mission:operation==='SURVEY'?'SURVEY':'MOVE',status:'TRANSIT',x:0,y:0,destination_x:1,destination_y:0,departure_at:NOW-60,arrival_at:NOW+120,...change});
const explored=(change:Partial<State>={})=>newEmpire({surveyed_systems:2,ships:[horizon()],...change});
const shell=(s:State,at='/universe')=><MemoryRouter initialEntries={[at]}><PixelShell state={s} catalog={catalog}>Tela</PixelShell></MemoryRouter>;
const guide=()=>screen.queryByRole('dialog',{name:'Guia de primeiros passos'}),header=()=>document.querySelector('.px-header-actions')!.textContent;
const open=()=>fireEvent.click(screen.getByRole('button',{name:/^Guia \d\/6$|^Ajuda$/})),press=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
const title=()=>within(screen.getByRole('region',{name:'Guia de primeiros passos'})).getAllByRole('heading')[0].textContent,text=()=>document.querySelector('.ux-guide-body p')!.textContent;
const finish={districts:{processor:2},empire_levels:{orbital_engineering:1,energy_engineering:1}};

describe('the guide of the first session',()=>{
 it('opens by itself once for a new empire, and waits behind its button afterwards',()=>{
  const view=render(shell(newEmpire()));expect(guide()).toBeTruthy();expect(title()).toBe('Veja o que você produz');
  fireEvent.click(within(guide()!).getByRole('button',{name:'Fechar'}));expect(guide()).toBeNull();expect(header()).toContain('Guia 0/6');
  view.unmount();render(shell(newEmpire()));expect(guide()).toBeNull();open();expect(guide()).toBeTruthy();
 });
 it('counts at once what the player says, and keeps the dialog for the next step',()=>{
  render(shell(newEmpire()));press('Entendi');expect(title()).toBe('Construa a Horizon');expect(header()).toContain('Guia 1/6');
  press('Pular esta etapa');expect(title()).toBe('Amplie o Processador');expect(header()).toContain('Guia 2/6');expect(screen.getByText('Construa a Horizon (pulada)')).toBeTruthy();
 });
 it('goes to its end by skips alone, without closing',()=>{
  render(shell(newEmpire()));for(let i=0;i<6;i++)press('Pular esta etapa');
  expect(screen.getByRole('heading',{name:'Seu império anda sozinho'})).toBeTruthy();expect(header()).toContain('Ajuda');
 });
 it.each([
  ['ship','the Horizon is ordered',{ships:[horizon(NOW+900)]}],
  ['processor','the work is ordered',{construction:[{id:'processor',started_at:NOW,complete_at:NOW+9}]}],
  ['processor','the work is finished',{districts:{processor:2}}],
  ['research','any research runs',{research_domains:{...planetSnapshot().research_domains,military:{active:'weapons',remaining_work:9,complete_at:NOW+9}}}],
  ['research','any research is finished',{empire_levels:{orbital_engineering:1,weapons:1}}],
  ['research','the first technology goes up',{empire_levels:{orbital_engineering:2}}],
 ] as [string,string,Partial<State>][])('ticks %s when %s',(step,_,change)=>{
  expect(doneByServer(newEmpire())).toEqual([]);expect(doneByServer(newEmpire(change))).toEqual([step]);
 });
 it('does not take another work, ship or travel for a step',()=>{
  expect(doneByServer(newEmpire({construction:[{id:'ore_extractor',started_at:NOW,complete_at:NOW+9}],districts:{processor:1,ore_extractor:5},ships:[{...horizon(),hull_id:'wayfarer_hull'}],fleets:[flight('MOVE')]}))).toEqual([]);
  expect(doneByServer(newEmpire({ships:[horizon()],fleets:[flight('MOVE')]}))).toEqual(['ship']);
  // A mission that was called back explored nothing.
  expect(doneByServer(newEmpire({ships:[horizon()],fleets:[flight('RETURN')]}))).toEqual(['ship']);
 });
 it('ticks the mission on the way and after it, and the return only at home',()=>{
  const steps=(s:State)=>doneByServer(s).filter(id=>['resources','mission','return'].includes(id));
  expect(steps(newEmpire({ships:[horizon()],fleets:[flight('SURVEY')]}))).toEqual(['mission']);
  // It arrived, and its order has not been resolved yet.
  expect(steps(explored({fleets:[flight('SURVEY',{status:'ARRIVED'})]}))).toEqual(['resources','mission']);
  expect(steps(explored({fleets:[flight('RETURN')]}))).toEqual(['resources','mission']);
  expect(steps(explored({fleets:[flight('STATIONED',{status:'ARRIVED'})]}))).toEqual(['resources','mission','return']);
  // Later travels do not take it back: the second survey, a freighter that returns, and who explored twice.
  expect(steps(explored({fleets:[flight('SURVEY')]}))).toContain('return');
  expect(steps(explored({ships:[horizon(),{...horizon(NOW,'cargo'),hull_id:'wayfarer_hull'}],fleets:[flight('RETURN',{ship_ids:['cargo']})]}))).toContain('return');
  expect(steps(explored({surveyed_systems:3,fleets:[flight('RETURN')]}))).toContain('return');
 });
 it('needs no ship that is still there: who explored has built one',()=>expect(doneByServer(explored({ships:[]}))).toEqual(['resources','ship','mission','return']));
 it('ticks with the guide closed',()=>{
  const view=render(shell(newEmpire()));press('Entendi');fireEvent.click(within(guide()!).getByRole('button',{name:'Fechar'}));
  view.rerender(shell(newEmpire({ships:[horizon()],fleets:[flight('SURVEY')],...finish})));expect(header()).toContain('Guia 5/6');
  view.rerender(shell(explored({fleets:[flight('RETURN')],...finish})));expect(header()).toContain('Guia 5/6');
  view.rerender(shell(explored(finish)));expect(header()).toContain('Ajuda');expect(guide()).toBeNull();
 });
 it('says the same after a reload, in another browser and for work that came before the guide',()=>{
  const s=explored({fleets:[flight('RETURN')],...finish});let view=render(shell(s));expect(title()).toBe('Receba a nave de volta');expect(header()).toContain('Guia 5/6');
  view.unmount();view=render(shell(s));expect(header()).toContain('Guia 5/6');
  view.unmount();localStorage.clear();render(shell(s));expect(header()).toContain('Guia 5/6');
 });
 it('leaves alone an account with a second planet, and a server that does not count the systems',()=>{
  const s=newEmpire(),view=render(shell({...s,planets:[...s.planets!,{...s.planets![0],id:'second',home:false}]}));expect(screen.queryByRole('dialog')).toBeNull();expect(header()).toContain('Ajuda');
  view.unmount();render(shell({...s,surveyed_systems:undefined}));expect(screen.queryByRole('dialog')).toBeNull();expect(header()).toContain('Ajuda');
 });
 it('starts from zero for the empire after an extinction',()=>{
  const view=render(shell(explored(finish)));open();press('Continuar jogando');expect(header()).toContain('Ajuda');
  server.universe={...server.universe,empire_id:'second-empire'};view.rerender(shell(newEmpire()));expect(guide()).toBeTruthy();expect(header()).toContain('Guia 0/6');
 });
 it('does not come back after its end was closed',()=>{
  const view=render(shell(explored(finish)));open();press('Continuar jogando');
  view.rerender(shell(explored({...finish,fleets:[flight('RETURN')]})));expect(header()).toContain('Ajuda');
 });
 it('works in a browser that refuses its storage',()=>{
  // The page keeps in its memory what the storage refused, so this empire has a name of its own.
  server.universe={...server.universe,empire_id:'refused'};
  for(const method of ['getItem','setItem'] as const)vi.spyOn(Storage.prototype,method).mockImplementation(()=>{throw new DOMException('refused','SecurityError');});
  const view=render(shell(newEmpire()));press('Entendi');expect(title()).toBe('Construa a Horizon');fireEvent.click(within(guide()!).getByRole('button',{name:'Fechar'}));
  view.unmount();render(shell(newEmpire()));expect(guide()).toBeNull();expect(header()).toContain('Guia 1/6');
 });
 it('takes what it cannot read in the storage for nothing',()=>{
  for(const broken of ['{','7','{"skipped":7}']){localStorage.setItem('starz.guide.v2.new-empire',broken);const view=render(shell(newEmpire()));expect(header()).toContain('Guia 0/6');view.unmount();}
 });
 it('hides the manual until the end',()=>{
  const view=render(shell(newEmpire()));expect(screen.queryAllByText('Manual de bordo')).toEqual([]);
  fireEvent.click(within(guide()!).getByRole('button',{name:'Fechar'}));view.rerender(shell(explored(finish)));open();expect(screen.getByRole('heading',{name:'Manual de bordo',hidden:true})).toBeTruthy();
 });
 it('closes when its link leads to the screen that is open',()=>{
  render(shell(newEmpire(),'/economy'));fireEvent.click(screen.getByRole('link',{name:'Ver produção'}));expect(guide()).toBeNull();
 });
 it('chooses in the address what a step names',()=>{
  render(shell(newEmpire()));const to=(name:string)=>within(guide()!).getByRole('link',{name}).getAttribute('href');
  expect([to('Construa a Horizon'),to('Amplie o Processador'),to('Inicie uma pesquisa'),to('Explore um sistema vizinho')]).toEqual(['/shipyard','/development?building=processor','/research?tech=energy_engineering','/galaxy']);
 });
 it('says at the end what comes next, the protection with its date and the long run',()=>{
  const view=render(shell(explored(finish)));open();const said=()=>[...document.querySelectorAll('.ux-guide-body')].map(part=>part.textContent).join(' ');
  for(const part of ['Processador','Astrofísica colonial',`Ninguém pode atacar você até ${stamp(NOW+604800)}`,'Stargrave: uma nave de guerra construída em torno de uma estrela'])expect(said()).toContain(part);
  server.universe={...server.universe,players:[{id:'new-empire',self:true,protected_until:null}]};view.rerender(shell(explored(finish)));expect(said()).not.toContain('Ninguém pode atacar');
 });
});

describe('the clocks of the guide',()=>{
 const upTo5={...finish,ships:[horizon(NOW+125)]};
 const at=(s:State)=>{localStorage.setItem('starz.guide.v2.new-empire','{"understood":true}');return render(shell(s));};
 it('counts the assembly on the clock of the server, second by second, and then says how to explore',()=>{
  vi.setSystemTime((NOW-90000)*1000);at(newEmpire(upTo5));expect(title()).toBe('Explore um sistema vizinho');expect(text()).toBe('Sua Horizon fica pronta em 3min. Pode fechar o jogo: tudo continua.');
  act(()=>void vi.advanceTimersByTime(80000));expect(text()).toContain('pronta em 45s');
  act(()=>void vi.advanceTimersByTime(46000));expect(text()).toMatch(/^Toque em um sistema apagado/);
 });
 it('waits for the first Horizon, and for none when one is ready',()=>{
  const view=at(newEmpire({...finish,ships:[horizon(NOW+50),horizon(NOW+20,'b')]}));expect(text()).toContain('pronta em 20s');
  view.rerender(shell(newEmpire({...finish,ships:[horizon(NOW+50),horizon(NOW-1,'b')]})));expect(text()).toMatch(/^Toque em/);
 });
 it('says when a Horizon that was called back can explore',()=>{at(newEmpire({...finish,ships:[horizon()],fleets:[flight('RETURN')]}));expect(text()).toBe('Sua Horizon volta em 2min. Depois, explore com ela.');});
 it('counts both ways of the first mission, and the way home after it',()=>{
  const view=at(newEmpire({...finish,ships:[horizon()],fleets:[flight('SURVEY')]}));expect(title()).toBe('Receba a nave de volta');
  // 120 s to go and 180 s back.
  expect(text()).toBe('A Horizon chega em casa em 5min. Ela volta sozinha.');
  view.rerender(shell(explored({...finish,fleets:[flight('RETURN')]})));expect(text()).toContain('em casa em 2min');
  act(()=>void vi.advanceTimersByTime(121000));expect(text()).toBe('A Horizon está chegando em casa.');
 });
});

describe('the time beside what is missing',()=>{
 it.each(Object.entries(forecast))('foresees as the server: %s',(_,{state,resource,price,seconds})=>{
  const wait=timeToPay(state as unknown as State,resource,price);
  if(seconds===null)expect(typeof wait).toBe('string');else expect(Math.abs(wait as number-seconds)).toBeLessThan(Math.max(.01,seconds*1e-6));
 });
 const said=(name:keyof typeof forecast)=>missingText(forecast[name].state as unknown as State,forecast[name].resource,forecast[name].price);
 it('says the time at the speed of the universe',()=>{
  expect(said('the first 392 of alloy at the designed pace')).toBe('Faltam 392, em cerca de 1h 6min');expect(said('the same in a universe 600 times as fast')).toBe('Faltam 392, em cerca de 7s');
 });
 it('says why waiting does not help',()=>{
  expect(said('more than the store holds')).toBe('Faltam 83.501: o armazém guarda só 87.500');expect(said('no production')).toBe('Faltam 100: sem produção');
  expect(said('the ore ends and nothing brings more')).toBe('Faltam 100: a matéria-prima acaba antes');
  const falling=structuredClone(forecast['no production']);falling.state.districts={processor:1} as never;
  expect(missingText(falling.state as unknown as State,'raw_ore',5001)).toBe('Faltam 1: o consumo é maior que a produção');
 });
 it('says only the amount when the production is not known',()=>{const s=planetSnapshot();s.stocks={components:4};s.economic_districts=[];expect(missingText(s,'components',10)).toBe('Faltam 6');});
 it('stands in the cost of an order',()=>{const {state,resource,price}=forecast['the first 392 of alloy at the designed pace'];render(<Costs catalog={catalog} state={state as unknown as State} values={{[resource]:price}}/>);expect(screen.getByRole('listitem')).toHaveTextContent('Faltam 392, em cerca de 1h 6min');});
});

const planner=(s:State,at='/missions')=>render(<MemoryRouter initialEntries={[at]}><Routes><Route element={<Outlet context={{state:s,catalog,activePlanetId:s.active_planet?.id,execute:vi.fn(),setFeedback:vi.fn()}}/>}><Route path="/missions" element={<OperationsView/>}/></Route></Routes></MemoryRouter>);
describe('around the guide',()=>{
 it('says why no Horizon can go, with the clock, and lets it go when the clock ends',()=>{
  planner(newEmpire({ships:[horizon(NOW+75)]}));expect(screen.getByText('Em montagem: pronta em 2min')).toBeTruthy();act(()=>void vi.advanceTimersByTime(30000));expect(screen.getByText('Em montagem: pronta em 45s')).toBeTruthy();
  act(()=>void vi.advanceTimersByTime(46000));expect(screen.queryByText(/Em montagem/)).toBeNull();fireEvent.change(screen.getByLabelText('Quantidade Horizon'),{target:{value:'1'}});expect(screen.getByRole('button',{name:/^Escolher destino/})).toBeEnabled();
 });
 it.each([['RETURN','Em viagem: volta em 2min'],['SURVEY','Em viagem: chega ao destino em 2min']])('says where a Horizon is during %s',(operation,words)=>{planner(newEmpire({ships:[horizon()],fleets:[flight(operation)]}));expect(screen.getByText(words)).toBeTruthy();});
 it('asks for the ships before the calculation',()=>{planner(newEmpire({ships:[horizon()]}));fireEvent.click(screen.getByRole('tab',{name:'3 · Lançamento'}));expect(screen.getByText('Escolha as naves na etapa 1 para calcular a missão.')).toBeVisible();});
 it('takes no state of a fleet for a mission',()=>{for(const word of ['STATIONED','RETURN']){planner(newEmpire({ships:[horizon()]}),`/missions?mission=${word}`);expect(screen.getByLabelText(/^Missão/)).toHaveValue('SURVEY');cleanup();sessionStorage.clear();}});
 it('shows the result first, with both orders outside its pages',async()=>{
  vi.useRealTimers();server.answer.mockResolvedValue({eta_seconds:360,launch_fuel:40,fuel_id:'ion_fuel',cargo_capacity:5,origin:[9,9],destination:[1,0],departure_at:NOW,arrival_at:NOW+360,return_at:NOW+720,threat:{message:'Sem ameaças.'}});
  sessionStorage.setItem(`starz.mission.${planetSnapshot().active_planet!.id}`,'{"ids":["horizon"]}');planner(newEmpire({ships:[horizon()]}));fireEvent.click(screen.getByRole('tab',{name:'3 · Lançamento'}));
  for(const name of ['Calcular missão',/^Confirmar envio/])expect(screen.getByRole('button',{name}).closest('.content-pages')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Calcular missão'}));const result=await screen.findByText(/^Tempo de viagem: 6min/);
  expect(result.closest('.page-items')!.querySelector('p')).toBe(result);expect(screen.getByRole('button',{name:'Confirmar envio de 1 nave(s)'})).toBeEnabled();
 });
 it('closes the news when their link leads to the screen that is open',()=>{
  const before=newEmpire();localStorage.setItem('starz.last-visit.v1.e',JSON.stringify(visitSnapshot(before)));
  render(<MemoryRouter initialEntries={['/universe']}><ReturnSummary state={newEmpire({districts:{processor:2}})} catalog={catalog} empireId="e"/></MemoryRouter>);
  fireEvent.click(screen.getByRole('button',{name:/Novidades do império/}));expect(screen.getByRole('dialog')).toBeTruthy();fireEvent.click(screen.getByRole('link',{name:'Ver atividades e próximos passos'}));expect(screen.queryByRole('dialog')).toBeNull();
 });
 it('names an arrival by its place and a defense in Portuguese',()=>{
  const home=newEmpire().planets![0],before=visitSnapshot(newEmpire({fleets:[flight('RETURN'),flight('MOVE',{id:'far'})]})),after=newEmpire({unlocked_content:['planetary_shield'],fleets:[flight('STATIONED',{status:'ARRIVED',x:home.x,y:home.y}),flight('STATIONED',{id:'far',status:'ARRIVED',x:5,y:5})]});
  expect(changesSince(before,after,{...catalog,defenses:[{id:'planetary_shield',name:'Escudo planetário'}]} as unknown as Catalog)).toEqual([`Frota em casa, no sistema ${home.x}:${home.y}.`,'Frota chegou ao sistema 5:5.','Novo desbloqueio: Escudo planetário.']);
 });
 it('counts in Registros only what can be read there',()=>{
  const view=render(shell(explored(finish)));expect(header()).toBe('RegistrosAjuda');fireEvent.click(screen.getByRole('button',{name:'Registros'}));expect(screen.getByText('Nenhum novo registro.')).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'Fechar registros'}));
  const report=(id:string)=>({id,planet_id:'p',planet_name:`Mundo ${id}`,coordinates:[1,0,0],at:NOW,expires_at:NOW+9,status:'CURRENT',quality:1,detected:false});
  server.universe={...server.universe,intelligence:['a','b','c','d'].map(report)};view.rerender(shell(explored({...finish,notices:['Sistema 1:0 mapeado.',...newEmpire().notices]})));
  // Three reports of four are shown there, and one notice.
  expect(header()).toContain('Registros4');
 });
 const star=(x:number,home=false):GalaxySystem=>({id:`${x}:0`,x,y:0,distance:x,home,knowledge_level:home?'SURVEYED':'UNKNOWN'});
 it('moves the map for the focus of the keyboard, not for the one of a tap',()=>{
  const systems=[star(0,true),star(30)];render(<SpatialGalaxyMap systems={systems} center={[0,0]} roster={[]} fleets={[]} selected={systems[0]} onSelect={vi.fn()} onOpen={vi.fn()}/>);
  const far=screen.getByRole('button',{name:/coordenadas 30:0/}),camera=()=>document.querySelector('.galaxy-space')!.getAttribute('data-camera'),before=camera();
  const matches=vi.spyOn(far,'matches').mockReturnValue(false);fireEvent.focus(far);expect(camera()).toBe(before);expect(matches).toHaveBeenCalledWith(':focus-visible');
  matches.mockReturnValue(true);fireEvent.focus(far);expect(camera()).not.toBe(before);
 });
});
