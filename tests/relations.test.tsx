import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {MemoryRouter,Outlet,Route,Routes} from 'react-router-dom';
import {OperationsView} from '../frontend/src/universe/OperationsView';
import {lostLevels} from '../frontend/src/universe/BattleDetails';
import {battleKeys,battleResult,diplomacyOrders,spot,timeLeft,type Offer,type Player} from '../frontend/src/universe/relations/relations';
import type {BattleReport} from '../frontend/src/universe/defenseTypes';
import type {IntelligenceReportData} from '../frontend/src/universe/IntelligenceReport';
import {planetSnapshot} from './fixtures/planetIntegration';
import type {Catalog} from '../frontend/src/types/game';
import catalog from './fixtures/fleet-api-catalog.json';

const mock=vi.hoisted(()=>({api:vi.fn(),query:{} as {data?:unknown;error?:Error},refetch:vi.fn(),refreshed:vi.fn()}));
vi.mock('../frontend/src/universe/stellar',async importOriginal=>({...await importOriginal<typeof import('../frontend/src/universe/stellar')>(),useStellar:()=>({data:{projects:[],modules:[],units:[],contacts:[],module_cargo:50}})}));
vi.mock('../frontend/src/api/client',()=>({apiRequest:mock.api}));
vi.mock('@tanstack/react-query',()=>({useQuery:()=>({...mock.query,refetch:mock.refetch}),useQueryClient:()=>({invalidateQueries:mock.refreshed})}));
beforeEach(()=>{Object.assign(window,{innerWidth:1440,innerHeight:900});mock.api.mockResolvedValue({});mock.refreshed.mockResolvedValue(undefined);});
afterEach(()=>{cleanup();vi.clearAllMocks();sessionStorage.clear();});

const until=Date.UTC(2027,0,8,15)/1000;
type Change=Partial<Omit<Player,'relation'>>&{status?:string;proposal?:string;proposal_status?:string};
const player=(id:string,{status='neutral',proposal,proposal_status,...rest}:Change={}):Player=>({id,name:`Império ${id}`,self:false,planets:[],protected_until:null,...rest,relation:{status,proposal:proposal??null,...(proposal_status&&{proposal_status})}} as Player);
const offer=(id:string,change:Partial<Offer>={}):Offer=>({id,owner:'other',name:'Império other',give:'components',want:'raw_ore',give_amount:20,want_amount:30,planet_id:'far',...change});
const field={status:'CONFIRMED',value:{raw_ore:5}} as const;
const observation=(id:string,change:Partial<IntelligenceReportData>={}):IntelligenceReportData=>({id,planet_id:id,planet_name:`Mundo ${id}`,coordinates:[1,2,3],at:until-600,expires_at:until,status:'CURRENT',quality:2,detected:false,ships:field,defenses:{status:'UNKNOWN',value:null},stocks:field,ammunition:field,infrastructure:field,technology:field,...change});
const battle=(change:Partial<BattleReport>={}):BattleReport=>({kind:'fleet',planet_id:'planet-a',planet_name:'Mundo A',at:until,outcome:'attacker',attacker:'me',defender:'other',attacker_name:'Eu',defender_name:'Outro',defenses_before:[],defenses_after:[],loot:{},ammunition_after:{},...change});
type Data={players?:Player[];market?:Offer[];intelligence?:IntelligenceReportData[];battles?:BattleReport[];reports?:{at:number;message:string}[]};
function mount(data:Data|undefined,{tab='diplomacy',route=`/relations?tab=${tab}`,edit=(_:ReturnType<typeof planetSnapshot>)=>{}}={}){
 const setFeedback=vi.fn(),state=planetSnapshot();state.observed_at=until-3600;edit(state);
 const show=(next?:Data)=>{mock.query=next?{data:{empire_id:'me',players:[],market:[],reports:[],missions:[],...next}}:mock.query;return <MemoryRouter initialEntries={[route]}><Routes><Route element={<Outlet context={{state:{...state},catalog,activePlanetId:'owned',setFeedback}}/>}><Route path="*" element={<OperationsView/>}/></Route></Routes></MemoryRouter>;};
 const view=render(show(data));
 return {setFeedback,change:(next:Data)=>view.rerender(show(next))};
}
const card=(name:RegExp)=>screen.getByRole('button',{name,pressed:undefined});
const button=(name:string|RegExp)=>screen.getByRole('button',{name});
const sent=()=>mock.api.mock.calls.map(([path,options])=>[path,JSON.parse(options.body)]);
/** After an order the screen stays locked for as long as a double click. */
const unlocked=()=>act(()=>new Promise(done=>setTimeout(done,750)));

describe('the orders that the server takes',()=>{
 const on=(change:Change)=>{const {main,others}=diplomacyOrders(player('other',change));return {main:main?.name,off:[main,...others].flatMap(order=>order?.refused?[order.intent]:[])};};
 it.each([
  ['neutral',{},'Propor aliança',['accept','neutral']],
  ['neutral with a peace proposed',{proposal:'me',proposal_status:'neutral'},undefined,['accept','neutral']],
  ['alliance sent',{proposal:'me',proposal_status:'allied'},undefined,['accept']],
  ['alliance received',{proposal:'other',proposal_status:'allied'},'Aceitar aliança',[]],
  ['allied',{status:'allied'},undefined,['accept']],
  ['war',{status:'war'},'Propor paz',['accept']],
  ['peace received in a war',{status:'war',proposal:'other',proposal_status:'neutral'},'Aceitar paz',[]],
  ['protected',{protected_until:until},'Propor aliança',['accept','neutral','war']],
 ] as [string,Change,string|undefined,string[]][])('%s',(_,change,main,off)=>expect(on(change)).toEqual({main,off}));
 it('says what a new order does to the pending proposal and to the relation',()=>{
  const note=(change:Change,intent:string)=>{const {main,others}=diplomacyOrders(player('other',change));return [main,...others].find(order=>order?.intent===intent)?.note;};
  expect(note({proposal:'other',proposal_status:'allied'},'neutral')).toBe('Substitui a proposta recebida.');
  expect(note({proposal:'me',proposal_status:'allied'},'neutral')).toBe('Substitui sua proposta de aliança.');
  expect(note({},'neutral')).toBe('A relação já é neutra.');expect(note({status:'allied'},'neutral')).toBe('Se aceita, encerra a aliança.');
  expect(note({status:'allied'},'war')).toBe('Rompe a aliança agora.');
 });
});

describe('Diplomacia',()=>{
 it('names the relation, the protection and the proposal in words on each card',()=>{
  mount({players:[player('a',{status:'war'}),player('b',{status:'allied'}),player('c',{protected_until:until}),player('d',{proposal:'d',proposal_status:'allied'})]});
  expect(card(/^Império a\s*Em guerra/)).toBeTruthy();expect(card(/^Império b\s*Aliança/)).toBeTruthy();expect(card(/^Império c\s*Neutro\s*Protegido: 1 h 0 min/)).toBeTruthy();
  expect(card(/^Império d\s*Neutro\s*Propõe aliança/)).toHaveAttribute('aria-pressed','true');
 });
 it('says what the relation allows and forbids',()=>{
  mount({players:[player('a',{status:'war'}),player('b')]});
  const fact=(name:string)=>screen.getByText(name).parentElement!.textContent;
  expect(fact('Ataques e mísseis')).toContain('Permitido');expect(fact('Cessão de núcleo selado')).toContain('Proibido');
  fireEvent.click(card(/^Império b/));expect(fact('Ataques e mísseis')).toContain('Proibido');expect(fact('Cessão de núcleo selado')).toContain('Permitido');
 });
 it('keeps acceptance off without a proposal and war off against a protected empire, with the reason',()=>{
  mount({players:[player('me',{self:true}),player('other',{protected_until:until})]});
  expect(button('Aceitar proposta')).toBeDisabled();expect(button('Aceitar proposta')).toHaveAccessibleDescription('Nenhuma proposta recebida.');
  expect(button('Declarar guerra')).toBeDisabled();expect(button('Declarar guerra')).toHaveAccessibleDescription(/^Sob proteção até 08\/01\/2027/);
  expect(screen.getByText(/Sob proteção de iniciante até 08\/01\/2027/)).toBeTruthy();expect(screen.queryByText(/Ninguém pode declarar guerra contra você/)).toBeNull();
 });
 it('warns before a war and sends it once, only after the confirmation',async()=>{
  mount({players:[player('other')]});fireEvent.click(button('Declarar guerra'));
  expect(screen.getByRole('alert').textContent).toContain('libera ataques dos dois lados');
  // the second click of a double click
  fireEvent.click(button('Confirmar guerra contra Império other'));expect(mock.api).not.toHaveBeenCalled();
  await unlocked();fireEvent.click(button('Confirmar guerra contra Império other'));
  expect(sent()).toEqual([['/api/universe/diplomacy',{planet_id:'owned',target:'other',intent:'war'}]]);
 });
 it('warns a protected commander that the first war ends the protection',async()=>{
  mount({players:[player('me',{self:true,protected_until:until}),player('other')]});
  expect(screen.getByText(/Proteção de iniciante até 08\/01\/2027/)).toBeTruthy();
  fireEvent.click(button('Declarar guerra'));expect(screen.getByRole('alert').textContent).toContain('encerra a sua proteção');
  fireEvent.click(button('Manter proteção'));expect(screen.queryByRole('alert')).toBeNull();expect(mock.api).not.toHaveBeenCalled();
  await unlocked();fireEvent.click(button('Declarar guerra'));await unlocked();fireEvent.click(button('Encerrar proteção e declarar guerra'));
  expect(sent()).toEqual([['/api/universe/diplomacy',{planet_id:'owned',target:'other',intent:'war'}]]);
 });
 it('sends one order for a double click and is locked until the new state is here',async()=>{
  let arrive=()=>{};mock.refreshed.mockReturnValue(new Promise<void>(done=>{arrive=done;}));
  mount({players:[player('other')]});act(()=>{button('Propor aliança').click();button('Propor aliança').click();});
  expect(sent()).toEqual([['/api/universe/diplomacy',{planet_id:'owned',target:'other',intent:'propose'}]]);
  await unlocked();expect(button('Declarar guerra')).toBeDisabled();
  await act(async()=>arrive());await waitFor(()=>expect(button('Declarar guerra')).toBeEnabled());
 });
 it('gives the order to the empire on the screen after a change of page',async()=>{
  mount({players:Array.from({length:30},(_,i)=>player(String(i+10)))});
  fireEvent.click(button(/próxima/i));const name=screen.getByRole('button',{pressed:true}).querySelector('strong')!.textContent!;
  expect(name).not.toBe('Império 10');expect(screen.getByRole('heading',{name})).toBeTruthy();
  fireEvent.click(button('Propor aliança'));expect(sent()[0][1].target).toBe(name.split(' ')[1]);await unlocked();
 });
 it('keeps the chosen empire when the list changes order',()=>{
  const {change}=mount({players:[player('a'),player('b')]});fireEvent.click(card(/^Império b/));
  change({players:[player('b'),player('a',{proposal:'a',proposal_status:'allied'})]});
  expect(screen.getByRole('heading',{name:'Império b'})).toBeTruthy();
 });
 it('has the peace off while the relation is neutral, with the reason',()=>{
  mount({players:[player('other')]});expect(button('Propor paz')).toBeDisabled();expect(screen.getByText('A relação já é neutra.')).toBeTruthy();
 });
 it('counts the planets from 1, and names those that a report names',()=>{
  const world=(id:string,x:number,index:number)=>({id,x,y:0,index,home:false});
  mount({players:[player('other',{planets:[world('a',1,0),world('planet-a',2,2),world('c',3,1)]})],intelligence:[observation('a')],battles:[battle(),battle({planet_id:'c',planet_name:'órbita planetária'})]});
  expect(screen.getByText(/^Mundos conhecidos/)).toHaveTextContent('Mundos conhecidos: Mundo a · 1:0 · P1, Mundo A · 2:0 · P3, 3:0 · P2');
 });
 it('shows the refusal of the server and asks for the new state',async()=>{
  mock.api.mockRejectedValue(new Error('Império sob proteção.'));const {setFeedback}=mount({players:[player('other')]});
  fireEvent.click(button('Propor aliança'));await waitFor(()=>expect(setFeedback).toHaveBeenCalledWith({kind:'error',message:'Império sob proteção.'}));
  await waitFor(()=>expect(mock.refreshed).toHaveBeenCalledWith({queryKey:['universe']}));expect(setFeedback).toHaveBeenCalledTimes(1);
 });
 it('tells loading, failure and nobody known apart',()=>{
  mock.query={};mount(undefined);expect(screen.getByRole('status').textContent).toContain('Consultando o universo');cleanup();
  mock.query={error:new Error('Servidor fora do ar')};mount(undefined);expect(screen.getByRole('alert').textContent).toContain('Servidor fora do ar');
  fireEvent.click(button('Tentar novamente'));expect(mock.refetch).toHaveBeenCalledTimes(1);cleanup();
  mount({players:[player('me',{self:true})]});expect(screen.getByText('Nenhum outro império conhecido neste universo.')).toBeTruthy();expect(screen.queryByRole('alert')).toBeNull();
 });
 it('keeps the last answer on the screen when an update fails',()=>{
  mount({players:[player('other')]});cleanup();mock.query={...mock.query,error:new Error('tempo esgotado')};mount(undefined);
  expect(screen.getByRole('alert').textContent).toContain('Sem atualização do servidor: tempo esgotado');expect(card(/^Império other/)).toBeTruthy();
 });
});

describe('Mercado',()=>{
 const rich=(state:ReturnType<typeof planetSnapshot>)=>{state.stocks={...state.stocks,raw_ore:100};state.empire_levels={logistics:1};};
 it('shows what the player pays and gets after the fee, from whom, and accepts the offer on the screen',async()=>{
  mount({market:[offer('one'),offer('two',{name:'Império z',give_amount:50,want_amount:10})]},{tab:'market',edit:rich});
  fireEvent.click(card(/Império z/));const text=screen.getByRole('button',{pressed:true}).textContent;expect(text).toMatch(/45 .*por 10 .*Câmbio 0,222 · Império z/);
  fireEvent.click(button('Aceitar troca'));fireEvent.click(button('Aceitar troca'));
  expect(sent()).toEqual([['/api/universe/market',{planet_id:'owned',action:'accept',order_id:'two'}]]);await unlocked();
 });
 it.each([
  ['without Logística',(s:ReturnType<typeof planetSnapshot>)=>{rich(s);s.empire_levels={};},'Requer Logística 1.'],
  ['without the stock',(s:ReturnType<typeof planetSnapshot>)=>{rich(s);s.stocks.raw_ore=29.5;},/^Faltam 0,5 de /],
 ])('does not accept %s and says why',(_,edit,reason)=>{mount({market:[offer('one')]},{tab:'market',edit});expect(button('Aceitar troca')).toBeDisabled();expect(screen.getByText(reason)).toBeTruthy();});
 it('marks the own offers and cancels the chosen one',async()=>{
  mount({market:[offer('one'),offer('mine',{owner:'me',planet_id:'owned'}),offer('second',{owner:'me',planet_id:'owned',give_amount:70})]},{tab:'market',edit:rich});
  const own=screen.getAllByRole('button',{name:/SUA$/});expect(own).toHaveLength(2);expect(own[0]).toHaveAttribute('aria-pressed','true');expect(screen.queryByRole('button',{name:'Aceitar troca'})).toBeNull();
  fireEvent.click(own[1]);expect(own[1].textContent).toContain('por 70 ');
  fireEvent.click(button('Cancelar oferta'));expect(sent()).toEqual([['/api/universe/market',{planet_id:'owned',action:'cancel',order_id:'second'}]]);await unlocked();
 });
 it('cancels only from the world of the offer and names it',()=>{
  mount({market:[offer('mine',{owner:'me',planet_id:'far'})]},{tab:'market',edit:state=>{rich(state);state.planets=[{id:'far',name:'Longe',x:4,y:5,planet_index:0,population_total:1,home:false}];}});
  expect(button('Cancelar oferta')).toBeDisabled();expect(screen.getByText('Só em Longe.')).toBeTruthy();expect(screen.getByText(/Selecione Longe \(4:5\)/)).toBeTruthy();
 });
 it('offers no order when the chosen offer leaves the list',()=>{
  const {change}=mount({market:[offer('one'),offer('two')]},{tab:'market',edit:rich});change({market:[offer('two')]});
  expect(screen.getByRole('heading',{name:'Oferta encerrada'})).toBeTruthy();expect(screen.queryByRole('button',{name:'Aceitar troca'})).toBeNull();
  fireEvent.click(card(/Império other/));expect(button('Aceitar troca')).toBeEnabled();
 });
 const publish=(edit=rich)=>{const view=mount({market:[offer('one')]},{tab:'market',edit});fireEvent.click(screen.getByRole('tab',{name:'Publicar oferta'}));return view;};
 const type=(name:string,value:string)=>fireEvent.change(screen.getByLabelText(name),{target:{value}});
 it.each([
  ['more than the stock',()=>type('Quantidade oferecida','101'),'Estoque insuficiente para reservar esta oferta.'],
  ['nothing in return',()=>type('Quantidade desejada','0'),/maiores que zero/],
  ['more than the server takes',()=>type('Quantidade desejada','100000001'),/maiores que zero/],
  ['equal resources',()=>fireEvent.click(within(screen.getByRole('group',{name:'Receber'})).getAllByRole('button')[0]),'Escolha dois recursos diferentes.'],
 ])('does not publish %s and says why',(_,change,reason)=>{publish();expect(button('Publicar oferta')).toBeEnabled();change();expect(button('Publicar oferta')).toBeDisabled();expect(screen.getByText(reason)).toBeTruthy();});
 it('shows the stock and the rate before the click, publishes once and selects the new offer',async()=>{
  mock.api.mockResolvedValue({id:'new'});const {change}=publish();type('Quantidade oferecida','90');type('Quantidade desejada','50');
  expect(within(screen.getByRole('group',{name:'Oferecer'})).getAllByRole('button')[0].textContent).toContain('100 no planeta');
  expect(screen.getByLabelText('Revisão da oferta').textContent).toMatch(/Reserva90.*Recebe45.*Câmbio2/);
  fireEvent.click(button('Publicar oferta'));fireEvent.click(button('Publicar oferta'));
  expect(sent()).toEqual([['/api/universe/market',{planet_id:'owned',action:'offer',give:'raw_ore',want:'refined_alloy',give_amount:90,want_amount:50}]]);
  await unlocked();change({market:[offer('one'),offer('new',{owner:'me',planet_id:'owned'})]});
  expect(screen.getByRole('tab',{name:'Ofertas abertas (2)'})).toHaveAttribute('aria-selected','true');expect(card(/SUA$/)).toHaveAttribute('aria-pressed','true');
 });
 it('says its refusal aloud only while it is on the screen',()=>{
  publish();type('Quantidade oferecida','101');const short=()=>screen.getByText('Estoque insuficiente.');expect(short()).toHaveAttribute('role','status');
  fireEvent.click(screen.getByRole('tab',{name:/^Ofertas abertas/}));expect(short()).not.toHaveAttribute('role');
  fireEvent.click(screen.getByRole('tab',{name:'Publicar oferta'}));expect(short()).toHaveAttribute('role','status');fireEvent.click(screen.getByRole('link',{name:'Diplomacia'}));expect(short()).not.toHaveAttribute('role');
 });
 it('keeps the draft when an answer of the server arrives',()=>{
  const {change}=publish();type('Quantidade oferecida','33');change({market:[]});expect(screen.getByLabelText('Quantidade oferecida')).toHaveValue(33);
 });
});

describe('Relatórios',()=>{
 it('opens the observation that is on the screen',()=>{
  mount({intelligence:[observation('a'),observation('b',{status:'OUTDATED'})]},{tab:'reports'});
  fireEvent.click(card(/^Mundo b.*Desatualizado/));expect(screen.getByText(/Não use estes números/)).toBeTruthy();fireEvent.click(button('Abrir relatório'));
  expect(within(screen.getByRole('dialog',{name:'Relatório de inteligência'})).getByText('Mundo b')).toBeTruthy();
 });
 it('opens the battle that is on the screen, also after a new battle arrives',()=>{
  const old=battle({outcome:'defender'}),{change}=mount({battles:[battle(),old]},{tab:'reports'});
  fireEvent.click(screen.getByRole('tab',{name:'Batalhas (2)'}));fireEvent.click(card(/^Mundo A\s*Derrota/));change({battles:[battle({at:until+9}),battle(),old]});
  expect(screen.getByLabelText('Resultado').textContent).toContain('Derrota');fireEvent.click(button('Abrir relatório'));expect(screen.getByRole('dialog',{name:'Relatório de batalha'})).toBeTruthy();
 });
 it('says so when there is nothing, and keeps the diary',()=>{
  mount({reports:[{at:until,message:'Entrega concluída.'}]},{tab:'reports'});expect(screen.getByText('Nenhuma observação coletada.')).toBeTruthy();
  fireEvent.click(screen.getByRole('tab',{name:'Batalhas (0)'}));expect(screen.getByText('Nenhuma batalha registrada.')).toBeTruthy();
  fireEvent.click(screen.getByRole('tab',{name:'Diário'}));expect(screen.getByText(/Entrega concluída/)).toBeTruthy();
 });
 it('opens the diary from the market, where a delivery is written, and keeps the kind that was open last',()=>{
  mount({market:[offer('one')],reports:[{at:until,message:'Contrato comercial entregue: Componentes 9.'}]},{tab:'market'});
  fireEvent.click(screen.getByRole('link',{name:/Acompanhar entregas/}));
  expect(screen.getByRole('tab',{name:'Diário'})).toHaveAttribute('aria-selected','true');expect(screen.getByText(/Contrato comercial entregue/)).toBeVisible();
  const areas=within(screen.getByRole('navigation',{name:'Relações imperiais'}));
  fireEvent.click(screen.getByRole('tab',{name:'Batalhas (0)'}));expect(screen.getByRole('tab',{name:'Diário'})).toHaveAttribute('aria-selected','false');
  fireEvent.click(areas.getByRole('link',{name:'Mercado'}));fireEvent.click(areas.getByRole('link',{name:'Relatórios'}));
  expect(screen.getByRole('tab',{name:'Batalhas (0)'})).toHaveAttribute('aria-selected','true');
 });
 it('names what a battle and a bombardment took, and shows only what the report holds',()=>{
  const defense={id:'d',type:'point_defense',hp:5};
  mount({battles:[battle({attacker_losses:['x','y'],defender_losses:['z'],rounds:[]}),battle({kind:'stellar_bombardment',outcome:'resolved',at:until-9,defenses_before:[defense],infrastructure_losses:{civil_lab:7,refinery:1}})]},{tab:'reports',route:'/relations?tab=reports&report=battles'});
  const stats=()=>screen.getByLabelText('Resultado').textContent;
  expect(stats()).toContain('Naves perdidas3');expect(screen.getByText('Naves perdidas: atacante 2, defensor 1.')).toBeTruthy();expect(screen.queryByText(/^Níveis destruídos:/)).toBeNull();
  fireEvent.click(card(/bombardeio/));expect(stats()).toContain('Níveis destruídos8');expect(stats()).toContain('Defesas perdidas1');expect(stats()).not.toMatch(/Naves|Rodadas/);
  expect(screen.getByText(/^Níveis destruídos:.* × 7, .* × 1\.$/)).toBeTruthy();expect(screen.queryByText(/^Naves perdidas/)).toBeNull();expect(lostLevels({},{} as Catalog)).toBe('nenhum');
  fireEvent.click(button('Abrir relatório'));const report=within(screen.getByRole('dialog',{name:'Relatório de batalha'}));
  expect(report.getByText(/^Níveis destruídos:.* × 7, .* × 1\.$/)).toBeTruthy();expect(report.queryByText(/naves perdidas/)).toBeNull();
 });
 it('counts the planet of a report from 1',()=>{
  expect([spot([1,2]),spot([1,2,0])]).toEqual(['1:2','1:2 · P1']);
  mount({intelligence:[observation('a')],battles:[battle({coordinates:[1,2,3]})]},{tab:'reports'});
  expect(screen.getByText('INTELIGÊNCIA · 1:2 · P4')).toBeTruthy();expect(screen.getByText(/^1:2 · P4 · coleta/)).toBeTruthy();fireEvent.click(button('Abrir relatório'));
  expect(within(screen.getByRole('dialog')).getByText(/1:2 · P4 · qualidade/)).toBeTruthy();expect(document.body.textContent).not.toContain('1:2:3');cleanup();
  mount({battles:[battle({coordinates:[1,2,3]})]},{tab:'reports',route:'/relations?tab=reports&report=battles'});
  expect(screen.getByText('ATAQUE DE FROTA · 1:2 · P4')).toBeTruthy();fireEvent.click(button('Abrir relatório'));expect(within(screen.getByRole('dialog')).getByText(/^Planeta: Mundo A · 1:2 · P4\.$/)).toBeTruthy();
 });
 it('shows no word of the program for a result or a relation that it does not know',()=>{
  expect(battleResult(battle({outcome:'operational'}),'me').text).toBe('Resultado não informado');
  mount({players:[player('other',{status:'operational'})]});expect(document.body.textContent).not.toContain('operational');
 });
 it('gives the result from the side of the player',()=>{
  expect(battleResult(battle(),'me').text).toBe('Vitória');expect(battleResult(battle(),'other').text).toBe('Derrota');
  expect(battleResult(battle({attacker:undefined,defender:undefined}),'me').text).toBe('Atacante venceu');expect(battleResult(battle({outcome:'draw'}),'me').text).toBe('Sem vencedor');
 });
 it('gives equal battles different keys that a new battle does not change',()=>{
  const keys=battleKeys([battle(),battle()]);expect(new Set(keys).size).toBe(2);expect(battleKeys([battle(),battle(),battle()]).slice(1)).toEqual(keys);
 });
});

it('writes the time that is left without a zero',()=>expect([10,3600,90000].map(timeLeft)).toEqual(['1 min','1 h 0 min','1 d 1 h']));

it('does not put the notice about ships over the step of the destination',()=>{
 mount({},{route:'/missions',edit:state=>{state.ships=[];state.fleets=[];}});
 const notice=()=>document.querySelector('.ux-empty');expect(notice()).toBeTruthy();
 fireEvent.click(screen.getByRole('tab',{name:/^2/}));expect(notice()).toBeNull();expect(screen.getByLabelText('Missão')).toBeTruthy();
 fireEvent.click(screen.getByRole('tab',{name:/^3/}));expect(notice()).toBeTruthy();
});
