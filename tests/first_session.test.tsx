import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {MemoryRouter,Outlet,Route,Routes} from 'react-router-dom';
import {PixelShell} from '../frontend/src/pixel-command/PixelShell';
import {Costs} from '../frontend/src/universe/ExperienceUI';
import {OperationsView} from '../frontend/src/universe/OperationsView';
import {ReturnSummary} from '../frontend/src/universe/ReturnSummary';
import {FleetsView} from '../frontend/src/views/FleetsView';
import {SpatialGalaxyMap} from '../frontend/src/galaxy/SpatialGalaxyMap';
import {changesSince,guideProgress,missingText,timeToPay,visitSnapshot} from '../frontend/src/universe/experience';
import {stamp} from '../frontend/src/universe/relations/relations';
import type {Catalog,Fleet,GalaxySystem,Ship,State} from '../frontend/src/types/game';
import {planetSnapshot} from './fixtures/planetIntegration';
import rawCatalog from './fixtures/fleet-api-catalog.json';
import forecast from './fixtures/production-forecast.json';
const catalog=rawCatalog as unknown as Catalog,NOW=1_800_000_000;
const server=vi.hoisted(()=>({universe:{} as Record<string,unknown>,answer:vi.fn()}));
vi.mock('../frontend/src/universe/useUniverse',()=>({useUniverse:()=>({data:server.universe})}));
vi.mock('@tanstack/react-query',()=>({useQuery:()=>({data:server.universe}),useQueries:()=>[],useQueryClient:()=>({invalidateQueries:vi.fn()})}));
vi.mock('../frontend/src/api/client',()=>({apiRequest:(...all:unknown[])=>server.answer(...all)}));
vi.mock('../frontend/src/components/ships/ShipPreview',()=>({ShipPreview:()=>null}));
vi.mock('../frontend/src/universe/stellar',async original=>({...await original<object>(),useStellar:()=>({data:undefined})}));
beforeEach(()=>{vi.useFakeTimers();server.universe={empire_id:'new-empire',name:'Nova',players:[{id:'new-empire',self:true,name:'Nova',planets:[],protected_until:NOW+604800}],missions:[],fleet_limit:2};server.answer.mockReset();});
afterEach(()=>{cleanup();localStorage.clear();sessionStorage.clear();vi.restoreAllMocks();vi.useRealTimers();});

const BASE=['solar_field','orbital_shipyard','civil_district','ore_extractor','research_lab','processor'],BUILT=Object.fromEntries(BASE.map(id=>[id,1]));
/** What tests/test_start_from_nothing.py proves of a new empire. */
function newEmpire(change:Partial<State>={}):State{
 const s=planetSnapshot();return {...s,observed_at:NOW,first_session:[],ships:[],fleets:[],construction:[],empire_levels:{orbital_engineering:1},planets:[{...s.planets![0],home:true}],districts:{},capacities:{...s.capacities,energy_generation:0,energy_consumption:0,construction_slots:1,construction_slots_available:1},building_quotes:Object.fromEntries(BASE.map(id=>[id,{cost:{},duration:32,level:0,next_level:1}])),notices:['Universo persistente: a produção, pesquisa e frotas continuam enquanto você está offline.'],...change};
}
const horizon=(ready_at=NOW-1,id='horizon'):Ship=>({id,hull_id:'scout_hull',propulsion_id:'chemical_drive',fuel_id:'ion_fuel',crew:3,mass:10,ready_at});
const flight=(operation:string,change:Partial<Fleet>={}):Fleet=>({...planetSnapshot().fleets[0],id:'flight',ship_ids:['horizon'],operation,mission:operation==='SURVEY'?'SURVEY':'MOVE',status:'TRANSIT',x:0,y:0,destination_x:1,destination_y:0,departure_at:NOW-60,arrival_at:NOW+120,...change});
/** The steps that the server writes, in its order. */
const STEPS=[...BASE,'ship','research','mission','return'],upTo=(step:string,change:Partial<State>={})=>newEmpire({first_session:STEPS.slice(0,STEPS.indexOf(step)+1),ships:[horizon()],districts:BUILT,capacities:planetSnapshot().capacities,building_quotes:undefined,...change});
const way=(operation:string,change:Partial<Fleet>={})=>flight(operation,operation==='RETURN'?{x:1,y:0,destination_x:0,destination_y:0,...change}:change);
const shell=(s:State,at='/universe')=><MemoryRouter initialEntries={[at]}><PixelShell state={s} catalog={catalog}>Tela</PixelShell></MemoryRouter>;
const guide=()=>screen.queryByRole('dialog',{name:'Guia de primeiros passos'}),header=()=>document.querySelector('.px-header-actions')!.textContent;
const open=()=>fireEvent.click(screen.getByRole('button',{name:/^Guia \d\/7$|^Guia concluído$|^Ajuda$/})),press=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
const title=()=>within(screen.getByRole('region',{name:'Guia de primeiros passos'})).getAllByRole('heading')[0].textContent,text=()=>document.querySelector('.ux-guide-body p')!.textContent;
/** The pause in which the second click of a double click does nothing. */
const settle=()=>act(()=>void vi.advanceTimersByTime(700));

describe('the guide of the first session',()=>{
 it('opens by itself once for a new empire, and waits behind its button afterwards',()=>{
  const view=render(shell(newEmpire()));expect(guide()).toBeTruthy();expect(title()).toBe('Ligue a energia');
  fireEvent.click(within(guide()!).getByRole('button',{name:'Fechar'}));expect(guide()).toBeNull();expect(header()).toContain('Guia 0/7');
  view.unmount();render(shell(newEmpire()));expect(guide()).toBeNull();open();expect(guide()).toBeTruthy();
 });
 it('leaves the first step open when its link is followed, and has no button beside it but the one that skips',()=>{
  const view=render(shell(newEmpire()));expect([...document.querySelectorAll('.ux-guide-actions>*')].map(el=>el.textContent)).toEqual(['Ver o Campo solar','Pular esta etapa']);
  fireEvent.click(screen.getByRole('link',{name:'Ver o Campo solar'}));expect(guide()).toBeNull();expect(header()).toContain('Guia 0/7');
  view.rerender(shell(newEmpire({first_session:['solar_field']})));expect(header()).toContain('Guia 1/7');open();expect(title()).toBe('Construa a Horizon');
 });
 it('takes a double click on the button that skips for one',()=>{
  render(shell(newEmpire()));press('Pular esta etapa');press('Pular esta etapa');expect(title()).toBe('Construa a Horizon');
  fireEvent.click(document.querySelector('.ux-guide-actions a')!);expect(guide()).toBeTruthy();
  settle();press('Pular esta etapa');expect(title()).toBe('Abrigue gente e tire ferrita');expect(header()).toContain('Guia 2/7');expect(screen.getByText('Construa a Horizon (pulada)')).toBeTruthy();
 });
 it('goes to its end by skips alone, without closing',()=>{
  render(shell(newEmpire()));for(let i=0;i<7;i++){press('Pular esta etapa');settle();}
  expect(screen.getByRole('heading',{name:'Seu império anda sozinho'})).toBeTruthy();expect(header()).toContain('Ajuda');expect(screen.queryByText(/^Guia concluído\./)).toBeNull();
 });
 it('ticks what the server has written and nothing else',()=>{
  const done=(s:State)=>[...guideProgress(s,{},true).done];
  // Ships, works and research without the record are no steps: the server writes them, once.
  expect(done(newEmpire({ships:[horizon()],districts:{processor:2},empire_levels:{orbital_engineering:2},fleets:[flight('RETURN')]}))).toEqual([]);
  // A step is done when all that it builds was ordered.
  expect(done(newEmpire({first_session:['solar_field','ore_extractor','research']}))).toEqual(['energy']);expect(done(newEmpire({first_session:['solar_field','ore_extractor','civil_district','ship']}))).toEqual(['energy','base']);expect(done(newEmpire({first_session:['solar_field','orbital_shipyard','ship']}))).toEqual(['energy','ship']);
  expect(done(upTo('return'))).toEqual(['energy','ship','base','mission','research','industry','return']);
 });
 it('keeps what who began with an older version has done, and leaves at the end who had finished',()=>{
  // The server writes the whole base for them, also where their record had no second processor.
  const at=(first_session:string[],skipped:string[]=[])=>{const p=guideProgress(upTo('return',{first_session}),{skipped},true);return p.current?.id??p.finished;};
  expect(at(BASE)).toBe('ship');expect(at([...BASE,'ship'])).toBe('mission');expect(at([...BASE,'ship','research'])).toBe('mission');expect(at([...BASE,'ship','mission'])).toBe('research');expect(at([...BASE,'ship'],['resources','processor','research'])).toBe('mission');expect(at(STEPS)).toBe(true);
 });
 it('ticks with the guide closed, and keeps a step after a recall, a demolition and a lost ship',()=>{
  const view=render(shell(newEmpire()));fireEvent.click(within(guide()!).getByRole('button',{name:'Fechar'}));
  view.rerender(shell(upTo('mission',{fleets:[flight('SURVEY')]})));expect(header()).toContain('Guia 6/7');expect(guide()).toBeNull();
  view.rerender(shell(upTo('return',{fleets:[flight('RETURN')],ships:[],districts:{processor:1}})));expect(header()).toContain('Guia concluído');
 });
 it('says the same after a reload, and does not go back to the first step in another browser',()=>{
  const s=upTo('mission',{fleets:[way('RETURN')]});let view=render(shell(s));expect(title()).toBe('Receba a nave de volta');expect(header()).toContain('Guia 6/7');
  view.unmount();view=render(shell(s));expect(header()).toContain('Guia 6/7');
  view.unmount();localStorage.clear();render(shell(s));expect(header()).toContain('Guia 6/7');
 });
 const silent=()=>{expect(screen.queryByRole('dialog')).toBeNull();expect(header()).toContain('Ajuda');expect(screen.queryByText(/^Guia concluído\./)).toBeNull();};
 const unprotected=()=>{server.universe={...server.universe,players:[{id:'new-empire',self:true,protected_until:null}]};};
 it.each([null,undefined])('leaves alone an old empire, with one planet and with the protection: its record is %s',first_session=>{
  render(shell(newEmpire({first_session})));silent();open();expect(screen.queryByText('PRIMEIROS PASSOS CONCLUÍDOS')).toBeNull();expect(screen.queryByText('Etapas do guia')).toBeNull();expect(screen.getByRole('heading',{name:'Manual de bordo',hidden:true})).toBeTruthy();
 });
 it('ends with the protection, unfinished or not',()=>{
  unprotected();for(const s of [newEmpire(),upTo('research'),upTo('return')]){const view=render(shell(s));silent();view.unmount();}
 });
 it('waits for the answer that says who is protected',()=>{server.universe={};render(shell(newEmpire()));silent();});
 it('is there for an empire with a second planet that is still protected',()=>{const s=newEmpire();render(shell({...s,planets:[...s.planets!,{...s.planets![0],id:'second',home:false}]}));expect(guide()).toBeTruthy();});
 it('speaks at its end until it was opened once',()=>{
  const view=render(shell(upTo('mission')));fireEvent.click(within(guide()!).getByRole('button',{name:'Fechar'}));view.rerender(shell(upTo('return')));
  const said=screen.getByText('Guia concluído. Veja o que vem depois.');expect(said.closest('[role=status]')).toBeTruthy();expect(header()).toContain('Guia concluído');expect(screen.queryByRole('dialog')).toBeNull();
  press('Ver');expect(screen.getByRole('heading',{name:'Seu império anda sozinho'})).toBeTruthy();expect(screen.queryByText(/^Guia concluído\./)).toBeNull();
  press('Continuar jogando');silent();view.unmount();render(shell(upTo('return')));silent();
 });
 it('lets the message go and keeps its name on the button',()=>{
  render(shell(upTo('return')));press('Fechar aviso do guia');expect(screen.queryByText(/^Guia concluído\./)).toBeNull();expect(header()).toContain('Guia concluído');
  open();expect(screen.getByRole('heading',{name:'Seu império anda sozinho'})).toBeTruthy();expect(header()).toContain('Ajuda');
 });
 it('starts from zero for the empire after an extinction',()=>{
  const view=render(shell(upTo('return')));open();press('Continuar jogando');expect(header()).toContain('Ajuda');
  server.universe={...server.universe,empire_id:'second-empire'};view.rerender(shell(newEmpire()));expect(guide()).toBeTruthy();expect(header()).toContain('Guia 0/7');
 });
 it('works in a browser that refuses its storage',()=>{
  // The page keeps in its memory what the storage refused, so this empire has a name of its own.
  server.universe={...server.universe,empire_id:'refused'};
  for(const method of ['getItem','setItem'] as const)vi.spyOn(Storage.prototype,method).mockImplementation(()=>{throw new DOMException('refused','SecurityError');});
  const view=render(shell(newEmpire()));press('Pular esta etapa');
  view.unmount();render(shell(newEmpire()));expect(guide()).toBeNull();expect(header()).toContain('Guia 1/7');
 });
 it('takes what it cannot read in the storage for nothing',()=>{
  for(const broken of ['{','7','{"skipped":7}']){localStorage.setItem('starz.guide.v2.new-empire',broken);const view=render(shell(newEmpire()));expect(header()).toContain('Guia 0/7');view.unmount();}
 });
 it('hides the manual until the end',()=>{
  const view=render(shell(newEmpire()));expect(screen.queryAllByText('Manual de bordo')).toEqual([]);
  fireEvent.click(within(guide()!).getByRole('button',{name:'Fechar'}));view.rerender(shell(upTo('return')));open();expect(screen.getByRole('heading',{name:'Manual de bordo',hidden:true})).toBeTruthy();
 });
 it('closes when its link leads to the screen that is open',()=>{
  render(shell(newEmpire(),'/development?building=solar_field'));fireEvent.click(screen.getByRole('link',{name:'Ver o Campo solar'}));expect(guide()).toBeNull();
 });
 it('chooses in the address what a step names',()=>{
  render(shell(newEmpire()));const to=(name:string)=>within(guide()!).getByRole('link',{name}).getAttribute('href');
  expect([to('Construa a Horizon'),to('Abrigue gente e tire ferrita'),to('Explore um sistema vizinho'),to('Comece a pesquisar'),to('Faça liga')]).toEqual(['/shipyard','/development?building=civil_district','/galaxy','/research?tech=energy_engineering','/development?building=processor']);
 });
 it('says at the end what comes next, the protection with its date and the long run',()=>{
  render(shell(upTo('return')));open();const said=()=>[...document.querySelectorAll('.ux-guide-body')].map(part=>part.textContent).join(' ');
  for(const part of ['Processador','Funde colônias e faça alianças ou guerras com outros jogadores','Astrofísica colonial',`Ninguém pode atacar você até ${stamp(NOW+604800)}`,'Stargrave: uma nave de guerra construída em torno de uma estrela'])expect(said()).toContain(part);
 });
 it('names at its end what the base still lacks',()=>{
  const named={...catalog,districts:[...catalog.districts,...[['volatile_well','Poço de voláteis'],['fuel_refinery','Refinaria de combustível'],['civil_district','Distrito civil']].map(([id,name])=>({...catalog.districts[0],id,name,workforce:0,energy_consumption:0}))]} as Catalog;
  const said=(districts:Record<string,number>)=>{render(<MemoryRouter><PixelShell state={upTo('return',{districts:{...BUILT,...districts}})} catalog={named}>Tela</PixelShell></MemoryRouter>);open();const words=document.querySelector('.ux-guide-body p')!.textContent!;cleanup();localStorage.clear();return words;};
  expect(said({})).toMatch(/^Falta da base: Poço de voláteis e Refinaria de combustível\. Construa o Poço de voláteis primeiro\. Depois, amplie o Processador/);expect(said({volatile_well:1})).toMatch(/^Falta da base: Refinaria de combustível\. Construa a Refinaria primeiro\./);expect(said({volatile_well:1,fuel_refinery:1})).toMatch(/^O nível 2 do Distrito civil dá mais uma equipe de construção\. Amplie o Distrito civil primeiro\. Depois, amplie/);expect(said({volatile_well:1,fuel_refinery:1,civil_district:2})).toMatch(/^Amplie o Processador sempre que puder/);
 });
 it('names at the end the building to begin with, by its name in the catalog, until the empire has one',()=>{
  const named={...catalog,districts:[...catalog.districts,{...catalog.districts[0],id:'civil_lab',name:'Laboratório de Engenharia Civil'}]} as Catalog,none={capacity:1,specialized:0,rate:1},science={civil:none,military:none,fundamental:none};
  const end=(s:State)=>{render(<MemoryRouter><PixelShell state={s} catalog={named}>Tela</PixelShell></MemoryRouter>);open();return document.querySelector('.ux-guide-body')!.textContent;};
  expect(end(upTo('return',{science}))).toContain('pesquise até Astrofísica colonial. Ela pede o Laboratório de Engenharia Civil. Ninguém');cleanup();localStorage.clear();
  expect(end(upTo('return',{science:{...science,civil:{...none,specialized:1}}}))).not.toContain('Ela pede');
 });
 it('stays closed after a double click on "Fechar", whose second click falls on the button of the guide',()=>{
  const view=render(shell(newEmpire())),at={clientX:600,clientY:25},close=(how:object)=>{fireEvent.click(within(guide()!).getByRole('button',{name:'Fechar'}),how);expect(guide()).toBeNull();};
  const again=(where:object)=>fireEvent.click(screen.getByRole('button',{name:/^Guia \d\/7$/}),where);close({...at,detail:1});again({...at,detail:2});expect(guide()).toBeNull();
  // Another place, the keyboard before or after, and a later click are choices.
  again({clientX:300,clientY:25,detail:1});expect(guide()).toBeTruthy();settle();
  close({...at,detail:0});again({...at,detail:1});expect(guide()).toBeTruthy();
  close({...at,detail:1});again({...at,detail:0});expect(guide()).toBeTruthy();settle();
  close({...at,detail:1});settle();again({...at,detail:1});expect(guide()).toBeTruthy();view.unmount();
 });
 it('says nothing of a protection that is over',()=>{unprotected();render(shell(upTo('return')));open();expect(document.querySelector('.ux-guide-body')!.textContent).not.toContain('Ninguém pode atacar');});
});

describe('what the guide says while it waits',()=>{
 const quote={ore_extractor:{cost:{refined_alloy:1008},duration:980,level:1,next_level:2}},busy=planetSnapshot().capacities;
 const building=(change:Partial<State>={})=>upTo('research',{ships:[horizon(NOW+125)],construction:[{id:'processor',started_at:NOW,complete_at:NOW+900}],stocks:{refined_alloy:1008,ion_fuel:20},building_quotes:quote,capacities:{...busy,construction_slots_available:1},...change});
 const button=()=>document.querySelector('.ux-guide-actions a')!,PAID={stocks:{refined_alloy:560,components:280,ion_fuel:20}};
 it('counts the assembly on the clock of the server, second by second, and then says how to explore',()=>{
  vi.setSystemTime((NOW-90000)*1000);render(shell(building()));expect(title()).toBe('Explore um sistema vizinho');expect(text()).toBe('Sua Horizon fica pronta em 3min. Enquanto isso, amplie o Extrator: o Processador vai gastar mais ferrita.');
  expect([button().textContent,button().getAttribute('href')]).toEqual(['Ver o Extrator','/development?building=ore_extractor']);
  act(()=>void vi.advanceTimersByTime(80000));expect(text()).toContain('pronta em 45s');
  act(()=>void vi.advanceTimersByTime(46000));expect(text()).toMatch(/^Toque em um sistema apagado/);expect(button().getAttribute('href')).toBe('/galaxy');
 });
 it.each([
  ['is already larger',{districts:{...BUILT,ore_extractor:2}}],['is already ordered',{construction:[{id:'processor',started_at:NOW,complete_at:NOW+900},{id:'ore_extractor',started_at:NOW,complete_at:NOW+900}]}],
  ['has no team',{capacities:{...busy,construction_slots_available:0}}],['cannot be paid',{stocks:{refined_alloy:900}}],['has no price',{building_quotes:undefined}],['has a processor that does not grow',{construction:[]}],
 ] as [string,Partial<State>][])('does not speak of the Extrator when it %s',(_,change)=>{render(shell(building(change)));expect(text()).toBe('Sua Horizon fica pronta em 3min. Pode fechar o jogo: tudo continua.');});
 it('waits for the first Horizon, and for none when one is ready',()=>{
  const view=render(shell(building({ships:[horizon(NOW+50),horizon(NOW+20,'b')]})));expect(text()).toContain('pronta em 20s');
  view.rerender(shell(building({ships:[horizon(NOW+50),horizon(NOW-1,'b')]})));expect(text()).toMatch(/^Toque em/);
 });
 it('leads to the Estaleiro when there is no Horizon',()=>{
  render(shell(upTo('research',{ships:[],...PAID})));expect(text()).toBe('Falta a Horizon. Construa uma no Estaleiro.');expect([button().textContent,button().getAttribute('href')]).toEqual(['Ir ao Estaleiro','/shipyard']);
 });
 it('says when a Horizon that was called back can explore',()=>{
  render(shell(upTo('research',{fleets:[flight('RETURN',{destination_x:0,destination_y:0})]})));expect(title()).toBe('Explore um sistema vizinho');expect(text()).toBe('Sua Horizon volta em 2min. Depois, explore com ela.');
  act(()=>void vi.advanceTimersByTime(121000));expect(text()).toBe('A Horizon está chegando em casa.');
 });
 it('counts both ways of the first mission, and on the way home leads to the star that was explored',()=>{
  const view=render(shell(upTo('mission',{fleets:[flight('SURVEY')]})));expect(title()).toBe('Receba a nave de volta');
  // 120 s to go and 180 s back.
  expect(text()).toBe('A Horizon chega em casa em 5min. Ela volta sozinha. Quando ela chega ao destino, a estrela acende no mapa. Pode fechar o jogo: tudo continua.');expect(button().getAttribute('href')).toBe('/fleets');
  view.rerender(shell(upTo('mission',{fleets:[way('RETURN')]})));expect(text()).toBe('A Horizon chega em casa em 2min. No mapa, toque na estrela que acendeu para ver os planetas. Pode fechar o jogo: tudo continua.');expect(button().getAttribute('href')).toBe('/galaxy');
  act(()=>void vi.advanceTimersByTime(121000));expect(text()).toBe('A Horizon está chegando em casa.');
 });
 it('leads to the map, and to no voyage, while no ship is on its way',()=>{
  localStorage.setItem('starz.guide.v2.new-empire','{"skipped":["mission"]}');const view=render(shell(upTo('research',PAID)));expect([button().textContent,button().getAttribute('href')]).toEqual(['Abrir o mapa','/galaxy']);expect(text()).not.toContain('Pode fechar o jogo');
  view.rerender(shell(upTo('research',{fleets:[flight('SURVEY')]})));expect([button().textContent,button().getAttribute('href')]).toEqual(['Ver a viagem','/fleets']);
 });
 it('promises no planets of a system when the mission was skipped and no ship was sent',()=>{
  localStorage.setItem('starz.guide.v2.new-empire','{"skipped":["mission"]}');render(shell(upTo('research',PAID)));
  expect(title()).toBe('Receba a nave de volta');expect(text()).toBe('Depois de explorar, a Horizon volta sozinha, e o sistema visitado mostra seus planetas no mapa.');
 });
 it('does not take a Horizon that was called back for the one that explored',()=>{
  render(shell(upTo('mission',{ships:[horizon(),horizon(NOW-1,'b')],fleets:[flight('RETURN',{destination_x:0,destination_y:0,arrival_at:NOW+5}),flight('SURVEY',{id:'other',ship_ids:['b']})]})));expect(text()).toContain('em casa em 5min');
 });
});

describe('the time beside what is missing',()=>{
 it.each(Object.entries(forecast))('foresees as the server: %s',(_,{state,resource,price,seconds})=>{
  const wait=timeToPay(catalog,state as unknown as State,resource,price);
  if(seconds===null)expect(typeof wait).toBe('string');else expect(Math.abs(wait as number-seconds)).toBeLessThan(Math.max(.01,seconds*1e-6));
 });
 const said=(name:keyof typeof forecast)=>missingText(catalog,forecast[name].state as unknown as State,forecast[name].resource,forecast[name].price);
 it('says the time at the speed of the universe',()=>{
  expect(said('the first 392 of alloy at the designed pace')).toBe('Faltam 392, em cerca de 1h 6min');expect(said('the same in a universe 600 times as fast')).toBe('Faltam 392, em cerca de 7s');
 });
 it('says why waiting does not help',()=>{
  expect(said('more than the store holds')).toBe('Faltam 83.501: o armazém guarda só 87.500');expect(said('no production')).toBe('Faltam 100: sem produção');
  expect(said('the ore ends and nothing brings more')).toBe('Faltam 100: a matéria-prima acaba antes');
  const falling=structuredClone(forecast['a stock that falls']);falling.state.districts={processor:3} as never;
  expect(missingText(catalog,falling.state as unknown as State,'raw_ore',5001)).toBe('Faltam 1: o consumo é maior que a produção');
 });
 it('takes no rounding of the computer for a production',()=>{
  // The plant uses all that the mine makes: 1 / 49 × 49 is a little less than 1.
  const s=structuredClone(forecast['no production']).state as unknown as State,plant=(id:string,processing:object,production:object)=>({id,energy_generation:0,energy_consumption:0,workforce:0,processing,production});
  s.districts={mine:1,plant:1};s.stocks={raw_ore:0};s.storage={raw_ore:1000};s.construction=[];s.economic_districts=[plant('mine',{},{raw_ore:1}),plant('plant',{raw_ore:49},{components:1})] as never;
  s.capacities={...s.capacities,energy_coverage:1,workforce_coverage:1};
  expect(1/49*49).toBeLessThan(1);expect(timeToPay(catalog,s,'raw_ore',100)).toBe('sem produção');
 });
 describe('with something under way that the screen cannot foresee',()=>{
  const {state,resource,price,seconds}=forecast['the first 392 of alloy at the designed pace'],base=state as unknown as State,start=base.observed_at!,soon=start+10,late=start+seconds!+10;
  const tech=(id:string,effects:Record<string,number>,milestones={})=>({id,effects,milestones}),known={...catalog,technologies:[tech('mining_tech',{mining:.1}),tech('late_mining',{sensors:.1},{3:{mining:.1}}),tech('energy_tech',{energy:.1}),tech('workers_tech',{workforce:.1}),tech('sensors_tech',{sensors:.1})]} as unknown as Catalog;
  const wait=(change:Partial<State>)=>timeToPay(known,{...base,...change},resource,price),research=(active:string,complete_at:number|null)=>({research_domains:{civil:{active,remaining_work:9,complete_at}}} as unknown as Partial<State>);
  const short=(key:string)=>({capacities:{...base.capacities,[key]:.9}}),work=(id:string,complete_at=soon)=>({construction:[{id,started_at:start,complete_at}]});
  const cargo=(operation:string,hull_id='wayfarer_hull',arrival_at=soon)=>({ships:[{...horizon(),hull_id}],fleets:[flight(operation,{arrival_at})]});
  it.each([
   ['a research of the mines',research('mining_tech',soon)],['one that helps them in a later level',research('late_mining',soon)],['a research that nobody knows',research('?',soon)],['one without an end',research('mining_tech',null)],
   ['one that a laboratory makes faster',{...research('mining_tech',late),...work('civil_lab')}],['one that another planet makes faster',{...research('mining_tech',late),planets:[1,2] as never}],['one that more energy makes faster',{...research('mining_tech',late),...short('energy_coverage')}],
   ['a research of energy that is short',{...research('energy_tech',soon),...short('energy_coverage')}],['a research of workers that are short',{...research('workers_tech',soon),...short('workforce_coverage')}],
   ['a defense',{defenses:{units:[],ammunition:{},queue:[{id:'q',type:'point_defense',count:1,repair:null,started_at:start,complete_at:soon}]}}],['a battery',work('orbital_battery')],
   ['a return with cargo',cargo('RETURN')],['a transport',cargo('TRANSPORT')],
  ] as [string,Partial<State>][])('says no time: %s',(_,change)=>expect(wait(change)).toBeUndefined());
  it.each([
   ['a research that ends later',research('mining_tech',late)],['a research of energy that is not short',research('energy_tech',soon)],['a research of workers that are not short',research('workers_tech',soon)],['a research of something else',research('sensors_tech',soon)],
   ['a defense that ends later',{defenses:{units:[],ammunition:{},queue:[{id:'q',type:'point_defense',count:1,repair:null,started_at:start,complete_at:late}]}}],['a repair',{defenses:{units:[],ammunition:{},queue:[{id:'q',type:'point_defense',count:1,repair:'u',started_at:start,complete_at:soon}]}}],
   ['a Horizon that returns',cargo('RETURN','scout_hull')],['a survey',cargo('SURVEY')],['a return after it',cargo('RETURN','wayfarer_hull',late)],['a fleet that stands',{ships:[{...horizon(),hull_id:'wayfarer_hull'}],fleets:[flight('RETURN',{arrival_at:soon,status:'ARRIVED'})]}],
  ] as [string,Partial<State>][])('says the time: %s',(_,change)=>expect(wait(change)).toBeCloseTo(seconds!,2));
  it('gives no reason either when it cannot be sure',()=>{const s=forecast['no production'];expect(timeToPay(known,{...s.state as unknown as State,...cargo('RETURN')},s.resource,s.price)).toBeUndefined();});
 });
 it('says only the amount when the production is not known',()=>{const s=planetSnapshot();s.stocks={components:4};s.economic_districts=[];expect(missingText(catalog,s,'components',10)).toBe('Faltam 6');});
 it('stands in the cost of an order',()=>{const {state,resource,price}=forecast['the first 392 of alloy at the designed pace'];render(<Costs catalog={catalog} state={state as unknown as State} values={{[resource]:price}}/>);expect(screen.getByRole('listitem')).toHaveTextContent('Faltam 392, em cerca de 1h 6min');});
});

const planner=(s:State,at='/missions')=>render(<MemoryRouter initialEntries={[at]}><Routes><Route element={<Outlet context={{state:s,catalog,activePlanetId:s.active_planet?.id,execute:vi.fn(),setFeedback:vi.fn()}}/>}><Route path="/missions" element={<OperationsView/>}/><Route path="/fleets" element={<FleetsView/>}/></Route></Routes></MemoryRouter>);
/** The last step of the planner, with one Horizon chosen and the answer of the server to the calculation. */
const launch=()=>{
 vi.useRealTimers();server.answer.mockResolvedValue({eta_seconds:360,launch_fuel:40,fuel_id:'ion_fuel',cargo_capacity:5,origin:[9,9],destination:[1,0],departure_at:NOW,arrival_at:NOW+360,return_at:NOW+720,threat:{message:'Sem ameaças.'}});
 sessionStorage.setItem(`starz.mission.${planetSnapshot().active_planet!.id}`,'{"ids":["horizon"]}');planner(newEmpire({ships:[horizon()]}));fireEvent.click(screen.getByRole('tab',{name:'3 · Lançamento'}));
};
describe('around the guide',()=>{
 it('says why no Horizon can go, with the clock, and lets it go when the clock ends',()=>{
  planner(newEmpire({ships:[horizon(NOW+75)]}));expect(screen.getByText('Em montagem: pronta em 2min')).toBeTruthy();act(()=>void vi.advanceTimersByTime(30000));expect(screen.getByText('Em montagem: pronta em 45s')).toBeTruthy();
  act(()=>void vi.advanceTimersByTime(46000));expect(screen.queryByText(/Em montagem/)).toBeNull();fireEvent.change(screen.getByLabelText('Quantidade Horizon'),{target:{value:'1'}});expect(screen.getByRole('button',{name:/^Escolher destino/})).toBeEnabled();
 });
 it.each([['RETURN','Em viagem: volta em 2min'],['SURVEY','Em viagem: chega ao destino em 2min']])('says where a Horizon is during %s',(operation,words)=>{planner(newEmpire({ships:[horizon()],fleets:[flight(operation)]}));expect(screen.getByText(words)).toBeTruthy();});
 it('asks for the ships before the calculation',()=>{planner(newEmpire({ships:[horizon()]}));fireEvent.click(screen.getByRole('tab',{name:'3 · Lançamento'}));expect(screen.getByText('Escolha as naves na etapa 1 para calcular a missão.')).toBeVisible();});
 it('takes no state of a fleet for a mission',()=>{for(const word of ['STATIONED','RETURN']){planner(newEmpire({ships:[horizon()]}),`/missions?mission=${word}`);expect(screen.getByLabelText(/^Missão/)).toHaveValue('SURVEY');cleanup();sessionStorage.clear();}});
 it('shows the result first, with both orders outside its pages',async()=>{
  launch();
  for(const name of ['Calcular missão',/^Confirmar envio/])expect(screen.getByRole('button',{name}).closest('.content-pages')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'Calcular missão'}));const result=await screen.findByText(/^Tempo de viagem: 6min/);
  expect([...result.closest('.page-items')!.querySelectorAll('p')].slice(0,2).map(p=>p.textContent)).toEqual(['Explorar o sistema 1:1. Vão: 1 Horizon.',result.textContent]);expect(screen.getByRole('button',{name:'Confirmar envio de 1 nave(s)'})).toBeEnabled();
 });
 it('goes back to the first page when the calculation comes',async()=>{
  // Each text fills a page.
  vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(80);vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockReturnValue({height:60,width:300,top:0,left:0,right:300,bottom:60,x:0,y:0,toJSON:()=>({})});
  launch();const pager=within(screen.getByLabelText('Paginação · Revisão da missão'));await waitFor(()=>expect(pager.getByText('1 / 3')).toBeVisible());
  fireEvent.click(pager.getByRole('button',{name:/^Próxima página/}));expect(pager.getByText('2 / 3')).toBeVisible();
  fireEvent.click(screen.getByRole('button',{name:'Calcular missão'}));await waitFor(()=>expect(pager.queryByText(/ \/ 3$/)).toBeNull());
  expect(pager.getByText(/^1 \/ /)).toBeVisible();expect(screen.getByText('Explorar o sistema 1:1.')).toBeVisible();
 });
 it('says that a fleet that stands is parked, not that it moves',()=>{
  planner(newEmpire({ships:[horizon()],fleets:[flight('STATIONED',{status:'ARRIVED',x:1})]}),'/fleets');
  expect(screen.getByRole('heading',{name:'Estacionada'})).toBeVisible();expect(screen.getByRole('button',{name:/^Estacionada, 1 nave, Em 1:0/})).toBeVisible();expect(screen.queryByText('Reposicionar')).toBeNull();
 });
 it('closes the news when their link leads to the screen that is open',()=>{
  const before=newEmpire();localStorage.setItem('starz.last-visit.v1.e',JSON.stringify(visitSnapshot(before)));
  render(<MemoryRouter initialEntries={['/universe']}><ReturnSummary state={newEmpire({districts:{processor:2}})} catalog={catalog} empireId="e"/></MemoryRouter>);
  fireEvent.click(screen.getByRole('button',{name:/Novidades do império/}));expect(screen.getByRole('dialog')).toBeTruthy();fireEvent.click(screen.getByRole('link',{name:'Ir para a Visão geral'}));expect(screen.queryByRole('dialog')).toBeNull();
 });
 it('names an arrival by its place and a defense in Portuguese',()=>{
  const home=newEmpire().planets![0],before=visitSnapshot(newEmpire({fleets:[flight('RETURN'),flight('MOVE',{id:'far'})]})),after=newEmpire({unlocked_content:['planetary_shield'],fleets:[flight('STATIONED',{status:'ARRIVED',x:home.x,y:home.y}),flight('STATIONED',{id:'far',status:'ARRIVED',x:5,y:5})]});
  expect(changesSince(before,after,{...catalog,defenses:[{id:'planetary_shield',name:'Escudo planetário'}]} as unknown as Catalog).map(news=>news.text).sort()).toEqual(['Frota chegou ao sistema 5:5.',`Frota em casa, no sistema ${home.x}:${home.y}.`,'Novo desbloqueio: Escudo planetário.']);
 });
 it('counts in Registros only what can be read there',()=>{
  const view=render(shell(upTo('return',{first_session:null})));expect(header()).toBe('RegistrosAjuda');fireEvent.click(screen.getByRole('button',{name:'Registros'}));expect(screen.getByText('Nenhum novo registro.')).toBeTruthy();fireEvent.click(screen.getByRole('button',{name:'Fechar registros'}));
  const report=(id:string)=>({id,planet_id:'p',planet_name:`Mundo ${id}`,coordinates:[1,0,0],at:NOW,expires_at:NOW+9,status:'CURRENT',quality:1,detected:false});
  server.universe={...server.universe,intelligence:['a','b','c','d'].map(report)};view.rerender(shell(upTo('return',{first_session:null,notices:['Sistema 1:0 mapeado.',...newEmpire().notices]})));
  // Three reports of four are shown there, and one notice.
  expect(header()).toContain('Registros4');
 });
 const star=(x:number,home=false):GalaxySystem=>({id:`${x}:0`,x,y:0,distance:x,home,knowledge_level:home?'SURVEYED':'UNKNOWN'});
 it('shows in the legend the sign that the map draws for an unknown star',()=>{
  const systems=[star(0,true),star(1)];render(<SpatialGalaxyMap systems={systems} center={[0,0]} roster={[]} fleets={[]} selected={systems[0]} onSelect={vi.fn()} onOpen={vi.fn()}/>);
  const drawn=document.querySelector('.spatial-system.unknown .unidentified-signal')!;expect(screen.getByText('Não identificado',{selector:'.spatial-legend span'}).querySelector('.unidentified-signal')!.innerHTML).toBe(drawn.innerHTML);
 });
 it('moves the map for the focus of the keyboard, not for the one of a tap',()=>{
  const systems=[star(0,true),star(30)];render(<SpatialGalaxyMap systems={systems} center={[0,0]} roster={[]} fleets={[]} selected={systems[0]} onSelect={vi.fn()} onOpen={vi.fn()}/>);
  const far=screen.getByRole('button',{name:/coordenadas 30:0/}),camera=()=>document.querySelector('.galaxy-space')!.getAttribute('data-camera'),before=camera();
  const matches=vi.spyOn(far,'matches').mockReturnValue(false);fireEvent.focus(far);expect(camera()).toBe(before);expect(matches).toHaveBeenCalledWith(':focus-visible');
  matches.mockReturnValue(true);fireEvent.focus(far);expect(camera()).not.toBe(before);
 });
});
