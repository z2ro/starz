import {afterEach,describe,expect,it,vi} from 'vitest';
import {act,cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {Link,MemoryRouter,Route,Routes} from 'react-router-dom';
import {planetSnapshot} from './fixtures/planetIntegration';
import rawCatalog from './fixtures/fleet-api-catalog.json';
import type {Catalog,State} from '../frontend/src/types/game';
import nextLevel from './fixtures/next-level.json';
import {label} from '../frontend/src/app/format';

const mocks=vi.hoisted(()=>({context:{} as Record<string,unknown>,universe:{} as Record<string,unknown>,send:(():Promise<unknown>=>Promise.resolve({}))}));
// The screen takes the context of the test, or the one of the real shell around it.
vi.mock('react-router-dom',async importOriginal=>{const router=await importOriginal<typeof import('react-router-dom')>();return {...router,useOutletContext:()=>router.useOutletContext()??mocks.context};});
vi.mock('../frontend/src/api/queries',()=>({useCatalogQuery:()=>({data:mocks.context.catalog}),useStateQuery:()=>({data:mocks.context.state})}));
vi.mock('../frontend/src/api/mutations',()=>({useGameMutation:()=>({mutateAsync:()=>mocks.send(),isPending:false})}));
vi.mock('../frontend/src/pixel-command/PixelShell',()=>({PixelShell:({children}:{children:React.ReactNode})=>children}));
vi.mock('../frontend/src/universe/useUniverse',()=>({useUniverse:()=>mocks.universe}));
vi.mock('@tanstack/react-query',()=>({useQueryClient:()=>({invalidateQueries:vi.fn()})}));
// A part that is too large for its page is drawn a second time, in a window.
vi.mock('../frontend/src/pixel-command/ContentPages',async()=>{const {useState}=await import('react'),{WorkspaceDialog}=await import('../frontend/src/pixel-command/WorkspaceDialog');return {ContentPages:({children}:{children:React.ReactNode})=>{const [open,setOpen]=useState(false);return <div>{children}<button onClick={()=>setOpen(true)}>Abrir em tela cheia</button>{open&&<WorkspaceDialog title="Detalhe da instalação" onClose={()=>setOpen(false)}>{children}</WorkspaceDialog>}</div>;}};});
import {shortage} from '../frontend/src/universe/experience';
import {Costs} from '../frontend/src/universe/ExperienceUI';
import {DefenseView} from '../frontend/src/universe/DefenseView';
import {DevelopmentView} from '../frontend/src/universe/DevelopmentView';
const live=rawCatalog as unknown as Catalog;
import {AppShell} from '../frontend/src/components/shell/AppShell';

afterEach(cleanup);
it('selects an installation and preserves the build action and shortage blocking',()=>{
 const state=planetSnapshot();state.population.available=100;state.stocks={raw_ore:100};
 const source=rawCatalog as Catalog;
 const districts=source.districts.filter(d=>['ore_extractor','solar_field'].includes(d.id)).map(d=>({...d,requires:[],workforce:0,energy_consumption:0}));
 const catalog={...source,districts,technologies:[]};
 const execute=vi.fn().mockResolvedValue({});
 mocks.context={state,catalog,activePlanetId:'planet-test',execute,busy:false,setFeedback:vi.fn()};
 mocks.universe={data:{buildings:districts.map(d=>({id:d.id,level:0,next_level:1,cost:{raw_ore:10},duration:10,production_multiplier:1}))},isFetching:false};
 render(<MemoryRouter><DevelopmentView/></MemoryRouter>);
 fireEvent.click(within(screen.getByRole('region',{name:'Instalações disponíveis'})).getByRole('button',{name:/Campo solar/}));
 expect(screen.getByRole('heading',{name:'Campo solar'})).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:'Ampliar Campo solar'}));
 expect(execute).toHaveBeenCalledWith('build',{id:'solar_field',planet_id:'planet-test'});
 cleanup();state.stocks={raw_ore:0};execute.mockClear();
 render(<MemoryRouter><DevelopmentView/></MemoryRouter>);
 expect((screen.getByRole('button',{name:/Ampliar Extrator/}) as HTMLButtonElement).disabled).toBe(true);
 expect(within(screen.getByRole('region',{name:'Detalhe da instalação'})).getByText(/Recursos insuficientes:/)).toBeTruthy();
 expect(execute).not.toHaveBeenCalled();
});
it('shows the pictures of five installations in the list and in the detail',()=>{
 const state=planetSnapshot();state.population.available=100;state.stocks={raw_ore:100};
 const source=rawCatalog as Catalog;
 const districts=source.districts.map(d=>({...d,requires:[],workforce:0,energy_consumption:0}));
 mocks.context={state,catalog:{...source,districts,technologies:[]},activePlanetId:'planet-test',execute:vi.fn(),busy:false,setFeedback:vi.fn()};
 mocks.universe={data:{buildings:districts.map(d=>({id:d.id,level:0,next_level:1,cost:{},duration:10,production_multiplier:1}))},isFetching:false};
 render(<MemoryRouter><DevelopmentView/></MemoryRouter>);
 const list=screen.getByRole('region',{name:'Instalações disponíveis'});
 expect(list.querySelector('.extractor-animation')).toBeNull();
 expect(screen.getByRole('region',{name:'Detalhe da instalação'}).querySelector('.extractor-animation .extractor-drill')).toBeTruthy();
 expect(screen.getByRole('region',{name:'Detalhe da instalação'}).querySelector('.extractor-animation .extractor-lights')).toBeTruthy();
 for(const [id,file] of Object.entries({ore_extractor:'ferrite_extractor.webp',civil_district:'civil_district.webp',research_lab:'planetary_research_center.webp',orbital_shipyard:'orbital_shipyard.webp',solar_field:'solar_field.webp'})){
  const item=districts.find(d=>d.id===id)!;
  const button=within(list).getByRole('button',{name:new RegExp(item.name)});
  expect(button.querySelector('.installation-art')?.getAttribute('data-building')).toBe(id);
  expect(button.querySelector('.installation-art')?.getAttribute('src')).toContain(file);
  fireEvent.click(button);
  expect(screen.getByRole('region',{name:'Detalhe da instalação'}).querySelector('.installation-art')?.getAttribute('data-building')).toBe(id);
  expect(!!screen.getByRole('region',{name:'Detalhe da instalação'}).querySelector('.extractor-animation')).toBe(id==='ore_extractor');
 }
});
it('keeps selection and construction available when browsing another grid page',()=>{
 const state=planetSnapshot();state.population.available=100;state.stocks={raw_ore:100};
 const source=rawCatalog as Catalog;
 const districts=source.districts.map(d=>({...d,requires:[],workforce:0,energy_consumption:0}));
 districts.push({...districts[0],id:'test_district',name:'Instalação de teste'});
 const execute=vi.fn().mockResolvedValue({});
 mocks.context={state,catalog:{...source,districts,technologies:[]},activePlanetId:'planet-test',execute,busy:false,setFeedback:vi.fn()};
 mocks.universe={data:{buildings:districts.map(d=>({id:d.id,level:0,next_level:1,cost:{},duration:10,production_multiplier:1}))},isFetching:false};
 render(<MemoryRouter><DevelopmentView/></MemoryRouter>);
 fireEvent.click(screen.getByRole('button',{name:'Próxima página · Instalações'}));
 fireEvent.click(screen.getByRole('button',{name:/Instalação de teste/}));
 expect(screen.getByRole('heading',{name:'Instalação de teste'})).toBeTruthy();
 expect(within(screen.getByRole('region',{name:'Instalações disponíveis'})).getByRole('button',{name:/Instalação de teste/})).toHaveAttribute('aria-pressed','true');
 fireEvent.click(screen.getByRole('button',{name:'Construir Instalação de teste'}));
 expect(execute).toHaveBeenCalledWith('build',{id:'test_district',planet_id:'planet-test'});
});
it('maps the six additional installations to their own artwork',()=>{
 const files={civil_lab:'civil_engineering_lab.webp',fuel_refinery:'fuel_refinery.webp',fundamental_lab:'fundamental_science_institute.webp',manufacturing:'advanced_manufacturing.webp',military_lab:'military_research_complex.webp',processor:'materials_processor.webp'};
 const state=planetSnapshot();state.population.available=100;state.stocks={raw_ore:100};
 const source=rawCatalog as Catalog;
 const districts=Object.keys(files).map(id=>({...source.districts[0],id,name:id,requires:[],workforce:0,energy_consumption:0}));
 mocks.context={state,catalog:{...source,districts,technologies:[]},activePlanetId:'planet-test',execute:vi.fn(),busy:false,setFeedback:vi.fn()};
 mocks.universe={data:{buildings:districts.map(d=>({id:d.id,level:0,next_level:1,cost:{},duration:10,production_multiplier:1}))},isFetching:false};
 render(<MemoryRouter><DevelopmentView/></MemoryRouter>);
 const list=screen.getByRole('region',{name:'Instalações disponíveis'});
 for(const [id,file] of Object.entries(files)){
  const button=within(list).getByRole('button',{name:new RegExp(id)});
  expect(button.querySelector('.installation-art')?.getAttribute('src')).toContain(file);
  fireEvent.click(button);
  expect(screen.getByRole('region',{name:'Detalhe da instalação'}).querySelector('.installation-art')?.getAttribute('src')).toContain(file);
 }
});
describe('the price of 10 inhabitants',()=>{
 const show=(stocks:Record<string,number>,level=0,capacity=200)=>{
  const state=planetSnapshot();state.population={total:100,available:100,capacity};state.stocks=stocks;state.empire_levels={recruitment:level};
  const technologies=[{id:'recruitment',name:'Apoio populacional',unlocks:[],effects:{recruitment:.08}}];
  mocks.context={state,catalog:{...rawCatalog as Catalog,technologies},activePlanetId:'planet-test',execute:vi.fn(),busy:false,setFeedback:vi.fn()};
  mocks.universe={data:{buildings:[]},isFetching:false};
  render(<MemoryRouter><DevelopmentView/></MemoryRouter>);
  const section=screen.getByRole('heading',{name:'População e trabalhadores'}).closest('section')!;
  return {section,costs:within(section).getAllByRole('listitem').map(item=>item.querySelector('strong')!.textContent),button:within(section).getByRole('button',{name:'Acolher 10 habitantes'})};
 };
 it('is what the order costs, and the stock that is just enough can pay it',()=>{
  const {costs,button,section}=show({volatiles:400,components:40});
  expect(costs).toEqual(['400','40']);expect(button).toBeEnabled();expect(within(section).queryByText(/Recursos insuficientes/)).toBeNull();
 });
 it('has cheaper volatiles with the technology, and the same components',()=>{
  const {costs,button}=show({volatiles:371,components:40},1);
  expect(costs).toEqual(['370,4','40']);expect(button).toBeEnabled();
 });
 it('says what is missing before the click',()=>{
  const {button,section}=show({volatiles:371,components:39});
  expect(within(section).getByText(/Recursos insuficientes:.*29 faltando.*1 faltando/)).toBeTruthy();expect(button).toBeDisabled();
 });
 describe('and the one of 100',()=>{
  const many=()=>screen.getByRole('button',{name:'Acolher 100 habitantes'}),say=()=>document.getElementById('recruit-many')!.textContent;
  it('is the same for each person, and is paid whole',()=>{
   show({volatiles:4000,components:400});expect(many()).toBeEnabled();expect(many()).toHaveAccessibleDescription('Para 100: Voláteis 4.000 · Componentes 400.');cleanup();
   show({volatiles:3999,components:400});expect(many()).toBeDisabled();expect(say()).toBe('Para 100: faltam Voláteis 1.');cleanup();
   show({volatiles:399,components:400});expect(many()).toBeDisabled();expect(document.getElementById('recruit-many')).toBeNull();
  });
  it('asks for a house for each of them',()=>{
   show({volatiles:9000,components:900},0,201);expect(many()).toBeEnabled();cleanup();
   const {button}=show({volatiles:9000,components:900},0,199);expect(many()).toBeDisabled();expect(say()).toBe('Para 100: não há casa; lugares livres: 99.');expect(button).toBeEnabled();
  });
 });
});

describe('the rules from the war',()=>{
 /** The Poço, the last Distrito civil and an ordinary installation, with nobody free and energy to spare. */
 function show(id:string,{level=0,free=0,energy=100}={}){
  const source=rawCatalog as Catalog,base=source.districts.find(d=>d.id==='ore_extractor')!;
  const districts=[{...base,workforce:4,energy_consumption:2,requires:[]},{...base,id:'volatile_well',name:'Poço de voláteis',workforce:4,energy_consumption:2,requires:[],production:{volatiles:10},builds_without_free_workers:true,last_level_stays:true},{...source.districts.find(d=>d.id==='civil_district')!,workforce:0,energy_consumption:0,requires:[]}];
  const state=planetSnapshot();state.population={total:100,available:free,capacity:300};state.stocks={};state.districts=Object.fromEntries(districts.map(d=>[d.id,level]));
  Object.assign(state.capacities,{energy_generation:energy,energy_consumption:0});const execute=vi.fn().mockResolvedValue({});
  mocks.context={state,catalog:{...source,districts,technologies:[]},activePlanetId:'planet-test',execute,busy:false,setFeedback:vi.fn()};
  mocks.universe={data:{buildings:districts.map(d=>({id:d.id,level,next_level:level+1,cost:{},duration:10,production_multiplier:1}))},isFetching:false};
  render(<MemoryRouter initialEntries={[`/development?building=${id}`]}><DevelopmentView/></MemoryRouter>);
  const detail=within(screen.getByRole('region',{name:'Detalhe da instalação'})),list=within(screen.getByRole('region',{name:'Instalações disponíveis'}));
  return {execute,detail,list,build:detail.getByRole('button',{name:/^(Construir|Ampliar) /})};
 }
 it('builds the Poço without free workers and says that it will use them',()=>{
  const {detail,list,build,execute}=show('volatile_well');
  expect(build).toBeEnabled();expect(detail.queryByText(/trabalhadores livres; há/)).toBeNull();
  expect(detail.getByText('Requisitos locais atendidos. A obra não exige trabalhadores livres; quando operar, usará 4.')).toBeTruthy();
  expect(detail.getByText('Trabalhadores').parentElement).toHaveTextContent('4 ao operar');
  expect(list.getByRole('button',{name:/Poço de voláteis/})).toHaveTextContent('Pronto para construir');
  expect(list.getByRole('button',{name:/Extrator/})).toHaveTextContent('Trabalhadores insuficientes');
  fireEvent.click(build);expect(execute).toHaveBeenCalledWith('build',{id:'volatile_well',planet_id:'planet-test'});
 });
 it('still asks for energy for the Poço, and for free workers for the others',()=>{
  const well=show('volatile_well',{energy:1});expect(well.build).toBeDisabled();expect(well.detail.getByText(/Precisa de 2 de energia livre/)).toBeTruthy();
  expect(well.list.getByRole('button',{name:/Poço de voláteis/})).toHaveTextContent('Energia insuficiente');
  expect(well.detail.getByText('Trabalhadores').parentElement).toHaveTextContent('4 ao operar');cleanup();
  const ore=show('ore_extractor');expect(ore.build).toBeDisabled();expect(ore.detail.getByText(/Precisa de 4 trabalhadores livres; há 0/)).toBeTruthy();
  expect(ore.detail.queryByText(/ao operar/)).toBeNull();
 });
 it.each([['volatile_well',/^Este é o último Poço de voláteis do planeta\. Sem ele, o planeta não produz Voláteis, necessários para acolher habitantes e fabricar liga\.$/],['civil_district',/^Este é o último Distrito civil do planeta\. Ele sustenta a colônia\.$/]])('refuses to demolish the last level of %s before the click, with the reason',(id,reason)=>{
  const {detail,execute}=show(id,{level:1});fireEvent.click(detail.getByRole('button',{name:'Demolir um nível'}));
  const dialog=within(detail.getByRole('group',{name:'Confirmar demolição'}));expect(dialog.getByText(reason)).toBeTruthy();
  const confirm=dialog.getByRole('button',{name:'Confirmar'});expect(confirm).toBeDisabled();fireEvent.click(confirm);expect(execute).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button',{name:'Cancelar'}));expect(detail.getByRole('button',{name:'Demolir um nível'})).toBeEnabled();
 });
 it.each([['volatile_well',2],['civil_district',2],['ore_extractor',1]])('demolishes %s at level %i',(id,level)=>{
  const {detail,execute}=show(id,{level});fireEvent.click(detail.getByRole('button',{name:'Demolir um nível'}));
  expect(detail.getByText(`Demolir o nível ${level} agora? Sem reembolso.`)).toBeTruthy();fireEvent.click(detail.getByRole('button',{name:'Confirmar'}));
  expect(execute).toHaveBeenCalledWith('demolish',{id,planet_id:'planet-test'});
 });
});
it('lets an order go when the rounded stock may pay the price, and refuses it a cent below',()=>{
 const price={volatiles:400/1.24};// 322,5806…
 expect(shortage({volatiles:322.58},price)).toEqual([]);expect(shortage({volatiles:322.57},price)).toHaveLength(1);
 expect(shortage({volatiles:400},{volatiles:400})).toEqual([]);expect(shortage({volatiles:399.99},{volatiles:400})).toHaveLength(1);
});
it.each([[322.58,false],[322.57,true]])('says in the costs that a resource is missing only when the rounded stock cannot pay: %s',(stock,missing)=>{
 const state=planetSnapshot();state.stocks={volatiles:stock};
 render(<Costs catalog={rawCatalog as unknown as Catalog} state={state} values={{volatiles:400/1.24}}/>);// 322,5806…
 const row=screen.getByRole('listitem');expect(row.classList.contains('ux-missing')).toBe(missing);
 if(missing)expect(row).toHaveTextContent(/Faltam/);else{expect(row).not.toHaveTextContent(/Faltam/);expect(row).toHaveTextContent('322,6 disponíveis');}
});

describe('an order of a building is seen where it was given',()=>{
 const NOW=1_800_000_000;
 afterEach(()=>vi.useRealTimers());
 /** A Processador at level 1 and the works of it, whose quote counts them. */
 function panel(ends:number[],execute=vi.fn().mockResolvedValue({})){
  const state=planetSnapshot();Object.assign(state,{observed_at:NOW,districts:{processor:1},construction:ends.map(left=>({id:'processor',started_at:NOW,complete_at:NOW+left}))});state.population.available=100;state.stocks={raw_ore:100};
  const districts=(rawCatalog as Catalog).districts.slice(0,1).map(d=>({...d,id:'processor',name:'Processador',requires:[],workforce:0,energy_consumption:0})),level=1+ends.length;
  mocks.context={state,catalog:{...rawCatalog as Catalog,districts,technologies:[]},activePlanetId:'planet-test',execute,busy:false,setFeedback:vi.fn()};
  mocks.universe={data:{buildings:[{id:'processor',level,next_level:level+1,cost:{raw_ore:10},duration:10,production_multiplier:level+1}]},isFetching:false};
  return execute;
 }
 const view=()=><MemoryRouter><DevelopmentView/></MemoryRouter>,inspector=()=>screen.getByRole('region',{name:'Detalhe da instalação'});
 it('says the level under way, its time, and that the button asks for another one',()=>{
  vi.useFakeTimers();panel([]);const shown=render(view());expect(inspector()).toHaveTextContent('NÍVEL 1 → 2');expect(screen.getByRole('button',{name:'Ampliar Processador'})).toBeEnabled();expect(inspector().querySelector('.order-note')).toBeNull();
  panel([1380]);shown.rerender(view());expect(inspector()).toHaveTextContent('Nível 2 em obra: pronto em 23min.');expect(inspector().querySelector('.eyebrow')).toHaveTextContent(/^NÍVEL 1$/);expect(inspector()).toHaveTextContent('Resultado do nível 3');
  const order=screen.getByRole('button',{name:'Pedir também o nível 3'});expect(screen.queryByRole('button',{name:'Ampliar Processador'})).toBeNull();
  // Right after the button: in the full screen of a phone, what follows the first button stays in view.
  expect(order.nextElementSibling).toHaveClass('order-note');
  act(()=>void vi.advanceTimersByTime(1340000));expect(inspector()).toHaveTextContent('pronto em 40s');
 });
 it('names two levels under way in the order in which they end',()=>{panel([1380,600]);render(view());expect(inspector()).toHaveTextContent('Nível 2 em obra: pronto em 10min. Nível 3 em obra: pronto em 23min.');expect(screen.getByRole('button',{name:'Pedir também o nível 4'})).toBeTruthy();});
 it('sends one order for a double click, also when the answer comes between both clicks, and takes the next one later',async()=>{
  vi.useFakeTimers();const execute=panel([]);const shown=render(view());fireEvent.click(screen.getByRole('button',{name:'Ampliar Processador'}));
  panel([1380],execute);await act(async()=>{await Promise.resolve();shown.rerender(view());});
  fireEvent.click(screen.getByRole('button',{name:'Pedir também o nível 3'}));expect(execute).toHaveBeenCalledTimes(1);
  await act(async()=>void await vi.advanceTimersByTimeAsync(800));fireEvent.click(screen.getByRole('button',{name:'Pedir também o nível 3'}));expect(execute).toHaveBeenCalledTimes(2);
 });
 it('takes an order again after a refusal',async()=>{
  vi.useFakeTimers();const execute=panel([],vi.fn().mockRejectedValue(new Error('recusada')));render(view());fireEvent.click(screen.getByRole('button',{name:'Ampliar Processador'}));
  await act(async()=>void await vi.advanceTimersByTimeAsync(800));fireEvent.click(screen.getByRole('button',{name:'Ampliar Processador'}));expect(execute).toHaveBeenCalledTimes(2);
 });
 describe('when the server refuses it in the window of a phone',()=>{
  const why='slots de construção ocupados ou indisponíveis';
  function phone(send:()=>Promise<unknown>,level=1){
   vi.useFakeTimers();vi.spyOn(window,'matchMedia').mockImplementation(query=>({matches:true,media:query,addEventListener(){},removeEventListener(){}} as unknown as MediaQueryList));
   panel([]);(mocks.context.state as {districts:Record<string,number>}).districts.processor=level;mocks.send=send;
   render(<MemoryRouter initialEntries={['/development']}><Routes><Route element={<AppShell/>}><Route path="/development" element={<DevelopmentView/>}/></Route></Routes></MemoryRouter>);
  }
  afterEach(()=>vi.restoreAllMocks());
  const dialog=()=>document.querySelector('dialog')!,said=()=>document.querySelector('dialog .order-refusal'),toast=()=>document.querySelector('.toast'),open=()=>fireEvent.click(screen.getByRole('button',{name:'Abrir em tela cheia'})),shut=()=>fireEvent.click(within(dialog()).getByRole('button',{name:'Fechar'}));
  const press=async(at:Element,name:string)=>{fireEvent.click(within(at as HTMLElement).getByRole('button',{name}));await act(async()=>void await vi.advanceTimersByTimeAsync(800));};
  const refuse=()=>vi.fn().mockRejectedValue(new Error(why));
  it('says why right after the button, once, in a line that waited for it',async()=>{
   phone(refuse());open();const line=said()!;expect(line).toHaveAttribute('role','status');expect(line).toBeEmptyDOMElement();
   await press(dialog(),'Ampliar Processador');expect(said()).toBe(line);expect(line).toHaveTextContent(why);expect(line.previousElementSibling).toBe(within(dialog()).getByRole('button',{name:'Ampliar Processador'}));
   expect(within(dialog()).getAllByText(why)).toHaveLength(1);expect(toast()).toHaveTextContent(why);expect(toast()).toHaveAttribute('role','alert');
  });
  it('takes it away with the next order, before its answer',async()=>{
   const send=refuse();phone(send);open();await press(dialog(),'Ampliar Processador');expect(said()).toHaveTextContent(why);
   send.mockReturnValue(new Promise(()=>{}));await press(dialog(),'Ampliar Processador');expect(send).toHaveBeenCalledTimes(2);expect(said()).toBeEmptyDOMElement();
  });
  it('takes it away with the window',async()=>{
   phone(refuse());open();await press(dialog(),'Ampliar Processador');expect(said()).toHaveTextContent(why);shut();expect(toast()).toHaveTextContent(why);open();expect(said()).toBeEmptyDOMElement();
  });
  it('leaves a refusal outside the window to the message of the shell, also when a window opens later',async()=>{
   phone(refuse());await press(inspector(),'Ampliar Processador');expect(toast()).toHaveTextContent(why);expect(screen.getAllByText(why)).toHaveLength(1);open();expect(said()).toBeEmptyDOMElement();
  });
  it('says nothing there when the order goes',async()=>{phone(vi.fn().mockResolvedValue({}));open();await press(dialog(),'Ampliar Processador');expect(toast()).toHaveTextContent('Construção iniciada.');expect(said()).toBeEmptyDOMElement();});
  it('says it of a demolition too',async()=>{phone(refuse(),2);open();await press(dialog(),'Demolir um nível');await press(dialog(),'Confirmar');expect(said()).toHaveTextContent(why);});
 });
});

describe('a refresh, an order and the prices',()=>{
 const NOW=1_800_000_000,source=rawCatalog as Catalog;
 /** An answer of the server: the works and the prices of one moment. */
 const answer=(level:number,works=0,price=10)=>{
  const state=planetSnapshot();Object.assign(state,{observed_at:NOW,districts:{processor:level},construction:Array.from({length:works},(_,i)=>({id:'processor',started_at:NOW,complete_at:NOW+600*(i+1)})),building_quotes:{processor:{level:level+works,next_level:level+works+1,cost:{raw_ore:price},duration:10}}});state.population.available=100;state.stocks={raw_ore:100};
  return state;
 };
 const districts=source.districts.slice(0,1).map(d=>({...d,id:'processor',name:'Processador',requires:[],workforce:0,energy_consumption:0}));
 const show=(state:unknown,universe:Record<string,unknown>,execute=vi.fn().mockResolvedValue({}),more={})=>{mocks.context={state,catalog:{...source,districts,technologies:[]},activePlanetId:'planet-test',execute,busy:false,setFeedback:vi.fn(),...more};mocks.universe=universe;return execute;};
 const view=()=><MemoryRouter><DevelopmentView/></MemoryRouter>;
 afterEach(()=>vi.useRealTimers());
 it('takes an order during a refresh in the background, and none while another is on its way or without a price',()=>{
  const execute=show(answer(1),{data:{buildings:[]},isFetching:true}),shown=render(view());expect(screen.getByRole('button',{name:'Ampliar Processador'})).toBeEnabled();
  fireEvent.click(screen.getByRole('button',{name:'Ampliar Processador'}));expect(execute).toHaveBeenCalledTimes(1);cleanup();
  show(answer(1),{data:{buildings:[]},isFetching:false},execute,{busy:true});render(view());expect(screen.getByRole('button',{name:'Ampliar Processador'})).toBeDisabled();cleanup();
  show({...answer(1),building_quotes:undefined},{isFetching:true});render(view());expect(screen.getByRole('button',{name:'Ampliar Processador'})).toBeDisabled();shown.unmount();
 });
 it('rests after an order until an answer counts it, however slow that answer is',async()=>{
  vi.useFakeTimers();const first=answer(1),execute=show(first,{isFetching:false}),shown=render(view()),press=(name:string)=>fireEvent.click(screen.getByRole('button',{name}));
  press('Ampliar Processador');await act(async()=>void await vi.advanceTimersByTimeAsync(5000));shown.rerender(view());
  expect(screen.getByRole('button',{name:'Ampliar Processador'})).toBeDisabled();press('Ampliar Processador');expect(execute).toHaveBeenCalledTimes(1);
  show(answer(1,1),{isFetching:false},execute);shown.rerender(view());press('Pedir também o nível 3');expect(execute).toHaveBeenCalledTimes(2);
 });
 it('says the next level from the answer that brings the works, when the other answer is older or newer',()=>{
  const old={data:{buildings:[{id:'processor',level:1,next_level:2,cost:{raw_ore:10},duration:10,production_multiplier:2}]},isFetching:false};
  // Another device has ordered level 2.
  show(answer(1,1,16),old);render(view());expect(screen.getByRole('button',{name:'Pedir também o nível 3'})).toBeEnabled();expect(screen.getByText('Resultado do nível 3')).toBeTruthy();expect(screen.getByRole('region',{name:'Detalhe da instalação'}).querySelector('.ux-costs strong')).toHaveTextContent('16');cleanup();
  show(answer(1),{data:{buildings:[{...old.data.buildings[0],level:2,next_level:3}]},isFetching:false});render(view());expect(screen.getByRole('region',{name:'Detalhe da instalação'})).toHaveTextContent('NÍVEL 1 → 2');
 });
 it('says "Construir" for the first level and "Ampliar" above it',()=>{show(answer(0),{});render(view());expect(screen.getByRole('button',{name:'Construir Processador'})).toBeEnabled();expect(screen.getByText('Resultado da construção')).toBeTruthy();cleanup();show(answer(1),{});render(view());expect(screen.getByRole('button',{name:'Ampliar Processador'})).toBeEnabled();expect(screen.getByText('Resultado da ampliação')).toBeTruthy();});
});
it('takes an order of a defense during a refresh in the background',()=>{
 const state=planetSnapshot(),item={id:'point_defense',kind:'structure',name:'Defesa de ponto',description:'',hull_points:1,damage:1,shield:0,energy_consumption:0,workforce:0,industrial_requirement:0,duration:10,requires:[],level_requires:{},modifiers:{}};
 mocks.context={state,catalog:{...rawCatalog as Catalog,defenses:[item]},activePlanetId:'planet-test',setFeedback:vi.fn()};
 mocks.universe={isFetching:true,data:{players:[],defenses:{operational:1,inventory:{units:[],ammunition:{},queue:[]},options:[{id:'point_defense',cost:{},requirements:[]}],repairs:[],strikes:[],battles:[]}}};
 vi.spyOn(window,'matchMedia').mockImplementation(query=>({matches:false,media:query,addEventListener(){},removeEventListener(){}} as unknown as MediaQueryList));
 render(<MemoryRouter><DefenseView/></MemoryRouter>);expect(screen.getByRole('button',{name:'Construir defesa'})).toBeEnabled();vi.restoreAllMocks();
});
describe('a double click on an order outside the buildings sends one',()=>{
 const NOW=1_800_000_000,unit={id:'p1',type:'orbital_platform',hp:1,charge:0,mode:'defense'},item={id:'point_defense',kind:'structure',name:'Defesa de ponto',description:'',hull_points:1,damage:1,shield:0,energy_consumption:0,workforce:0,industrial_requirement:0,duration:10,requires:[],level_requires:{},modifiers:{}};
 let second=0;
 /** The next answer of the server, which is another object each time. */
 const answer=()=>{const state=planetSnapshot();state.observed_at=NOW+second++;state.stocks={volatiles:10000,components:10000};state.population={total:100,available:100,capacity:400};mocks.context={...mocks.context,state};};
 afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();vi.unstubAllGlobals();});
 function mount(View:()=>React.ReactNode,ok=true){
  vi.useFakeTimers();vi.spyOn(window,'matchMedia').mockImplementation(query=>({matches:false,media:query,addEventListener(){},removeEventListener(){}} as unknown as MediaQueryList));
  const send=vi.fn().mockImplementation(async()=>new Response(JSON.stringify(ok?{}:{detail:'recusada'}),{status:ok?200:400})),feedback=vi.fn();vi.stubGlobal('fetch',send);
  mocks.context={catalog:{...live,defenses:[item,{...item,id:'orbital_missile_battery',missile_range:3}]},activePlanetId:'planet-test',execute:vi.fn(),busy:false,setFeedback:feedback};answer();
  mocks.universe={isFetching:false,data:{buildings:[],players:[{id:'enemy',name:'Inimigo',self:false,relation:{status:'war'},planets:[{id:'target',x:1,y:1,index:0}]}],defenses:{operational:1,inventory:{units:[unit,{...unit,id:'b1',type:'orbital_missile_battery'}],ammunition:{strategic_missile:9},queue:[]},options:[{id:'point_defense',cost:{},requirements:[]}],repairs:[{unit_id:'b1',id:'orbital_missile_battery',cost:{},duration:5,requirements:[]}],strikes:[],battles:[]}}};
  const view=()=><MemoryRouter><View/></MemoryRouter>,shown=render(view());return {send,feedback,draw:()=>shown.rerender(view())};
 }
 const wait=(ms:number)=>act(async()=>void await vi.advanceTimersByTimeAsync(ms));
 const press=(name:string)=>()=>fireEvent.click(screen.getByRole('button',{name,hidden:true}));
 it.each<[string,()=>React.ReactNode,()=>void]>([
  ['a defense',DefenseView,press('Construir defesa')],['a repair',DefenseView,press('Confirmar reparo')],
  ['the missiles',DefenseView,()=>{fireEvent.change(screen.getByLabelText('Planeta alvo'),{target:{value:'target'}});press('Confirmar lançamento de 1 mísseis')();}],
  ['the people',DevelopmentView,press('Acolher 10 habitantes')],['100 people',DevelopmentView,press('Acolher 100 habitantes')],['100 people after 10',DevelopmentView,()=>{press('Acolher 10 habitantes')();press('Acolher 100 habitantes')();}],
 ])('%s, also when the answer comes between both clicks; the next order goes after the rest',async(_,View,click)=>{
  for(const gap of [50,200,500,650]){
   const {send,draw}=mount(View);click();await wait(20);answer();draw();await wait(gap-20);click();await wait(0);expect(send,`${gap} ms`).toHaveBeenCalledTimes(1);
   await wait(700-gap);click();await wait(0);expect(send,`the next after ${gap} ms`).toHaveBeenCalledTimes(2);cleanup();vi.useRealTimers();
  }
 });
 it.each([['Acolher 10 habitantes','Acolher 100 habitantes'],['Acolher 100 habitantes','Acolher 10 habitantes']])('%s also takes the button of %s away',async(given,other)=>{
  const {draw}=mount(DevelopmentView),beside=()=>screen.getByRole('button',{name:other,hidden:true});expect(beside()).toBeEnabled();press(given)();await wait(900);expect(beside()).toBeDisabled();answer();draw();expect(beside()).toBeEnabled();
 });
 it.each<[string,()=>React.ReactNode,string]>([['a defense',DefenseView,'Construir defesa'],['the people',DevelopmentView,'Acolher 10 habitantes']])('%s waits for the answer that counts the order, and is free again after a refusal',async(_,View,name)=>{
  const {send,draw}=mount(View);press(name)();await wait(3000);expect(screen.getByRole('button',{name,hidden:true})).toBeDisabled();answer();draw();expect(screen.getByRole('button',{name,hidden:true})).toBeEnabled();expect(send).toHaveBeenCalledTimes(1);cleanup();vi.useRealTimers();
  const refused=mount(View,false);press(name)();await wait(650);expect(screen.getByRole('button',{name,hidden:true})).toBeDisabled();await wait(60);expect(screen.getByRole('button',{name,hidden:true})).toBeEnabled();expect(refused.feedback).toHaveBeenLastCalledWith({kind:'error',message:'recusada'});
 });
});
describe('what the next level adds, against the server',()=>{
 it.each(Object.entries(nextLevel))('%s',(_,{id,district,state,gives,uses})=>{
  const whole={...planetSnapshot(),...state} as unknown as State;mocks.context={state:whole,catalog:{...live,districts:[district],technologies:[]},activePlanetId:'planet-test',execute:vi.fn(),busy:false,setFeedback:vi.fn()};mocks.universe={};
  render(<MemoryRouter initialEntries={[`/development?building=${id}`]}><DevelopmentView/></MemoryRouter>);
  const said=[...screen.getByRole('region',{name:'Detalhe da instalação'}).querySelectorAll('.ux-benefits li')].map(li=>li.textContent!),number=(text:string)=>Number(text.match(/[\d.]+(,\d+)?/)![0].replaceAll('.','').replace(',','.'));
  const close=(text:string|undefined,value:number)=>{expect(text).toBeDefined();expect(Math.abs(number(text!)-value)).toBeLessThanOrEqual(value<1000?.051:.51);};
  for(const [r,n]of Object.entries(gives))close(said.find(text=>text.startsWith('+')&&(r==='energy'?text.endsWith(' de energia'):r==='research'?text.includes('trabalho/s'):text.endsWith(` ${label(live,r)}/min`))),n);
  for(const [r,n]of Object.entries(uses))close(said.find(text=>text.startsWith('Consome mais')&&text.includes(` ${label(live,r)}/min`)),n);
  expect(said).toHaveLength(Object.keys(gives).length+Object.keys(uses).length);expect(said.join()).not.toContain('nominal');
  const tile=within(screen.getByRole('region',{name:'Instalações disponíveis'})).getByRole('button',{pressed:true});expect(tile).toHaveTextContent(said[0]);
 });
});
describe('the price beside the name of an installation',()=>{
 it.each([[{raw_ore:120},500,/^Custo: Ferrita.* 120$/,false],[{raw_ore:120},119,/^Custo: Ferrita.* 120$/,true],[{},0,/^Custo: Sem custo$/,false]] as const)('%j with %d in the store',(price,stock,text,missing)=>{
  const state=planetSnapshot();state.stocks={raw_ore:stock};state.building_quotes={ore_extractor:{level:0,next_level:1,cost:price,duration:10}} as never;
  mocks.context={state,catalog:rawCatalog,activePlanetId:'planet-test',execute:vi.fn(),busy:false,setFeedback:vi.fn()};mocks.universe={};
  render(<MemoryRouter initialEntries={['/development?building=ore_extractor']}><DevelopmentView/></MemoryRouter>);const line=document.querySelector('.installation-price')!;
  expect(line.textContent).toMatch(text);expect(line.hasAttribute('data-missing')).toBe(missing);
 });
});
describe('a planet with nothing built',()=>{
 /** An empty home planet: the field is free, the yard asks for energy. The extractor is what this screen shows first on a planet with a base. */
 const empty=(districts:Record<string,number>={})=>{
  const state=planetSnapshot();state.districts=districts;state.population.available=100;state.stocks={refined_alloy:4000,components:1800};Object.assign(state.capacities,{energy_generation:0,energy_consumption:0,construction_slots:1,construction_slots_available:1});
  const list=(rawCatalog as Catalog).districts.filter(d=>['ore_extractor','solar_field','orbital_shipyard','processor','civil_district'].includes(d.id)).map(d=>({...d,requires:[]}));
  const free={cost:{},duration:32,level:0,next_level:1};state.building_quotes={solar_field:{...free,asks_free_capacity:false},ore_extractor:{...free,asks_free_capacity:false},processor:{...free,asks_free_capacity:false},orbital_shipyard:free,civil_district:free};
  mocks.context={state,catalog:{...rawCatalog,districts:list,technologies:[]},activePlanetId:'planet-test',execute:vi.fn().mockResolvedValue({}),busy:false,setFeedback:vi.fn()};mocks.universe={data:undefined,isFetching:false};
 };
 const detail=()=>screen.getByRole('region',{name:'Detalhe da instalação'});
 const installation=(id:string)=>render(<MemoryRouter initialEntries={['/development?building='+id]}><DevelopmentView/></MemoryRouter>);
 it('begins with the solar field, says that it is free and sends its order',async()=>{
  empty();render(<MemoryRouter><DevelopmentView/></MemoryRouter>);expect(within(detail()).getByRole('heading',{name:'Campo solar'})).toBeTruthy();
  expect(detail()).toHaveTextContent('Não custa nada: as peças vieram com a nave que pousou.');const order=screen.getByRole('button',{name:'Construir Campo solar'});expect(order).toBeEnabled();
  await act(async()=>void fireEvent.click(order));expect((mocks.context.execute as ReturnType<typeof vi.fn>).mock.calls).toEqual([['build',{id:'solar_field',planet_id:'planet-test'}]]);cleanup();
  // With something built it begins with the extractor.
  empty({solar_field:1});render(<MemoryRouter><DevelopmentView/></MemoryRouter>);expect(within(detail()).getByRole('heading',{name:'Extrator de ferrita'})).toBeTruthy();
 });
 it('promises one more team from the second civil district on, and none from the first',()=>{
  empty();installation('civil_district');expect(detail()).toHaveTextContent('Resultado da construção');expect(detail()).not.toHaveTextContent('equipe(s) de construção');cleanup();
  // Nor a level that has no price: there is none to order.
  empty();delete (mocks.context.state as State).building_quotes!.civil_district;installation('civil_district');expect(detail()).not.toHaveTextContent('equipe(s) de construção');cleanup();
  empty({civil_district:1});(mocks.context.state as State).building_quotes!.civil_district={cost:{},duration:32,level:1,next_level:2};installation('civil_district');expect(detail()).toHaveTextContent('+1 equipe(s) de construção');
 });
 it('names what gives more houses, and orders nothing: the district may be refused too',()=>{
  empty();Object.assign((mocks.context.state as State).population,{total:100,capacity:100});render(<MemoryRouter><DevelopmentView/></MemoryRouter>);expect(screen.getByText('Não há casa para mais 10 habitantes. O Distrito civil dá mais lugares.')).toBeTruthy();
 });
 it('goes to the installation of a link that is followed from this screen',()=>{
  empty({solar_field:1});render(<MemoryRouter initialEntries={['/development?building=solar_field']}><Link to="/development?building=orbital_shipyard">Ver o Estaleiro</Link><DevelopmentView/></MemoryRouter>);
  const follow=()=>fireEvent.click(screen.getByRole('link',{name:'Ver o Estaleiro'}));follow();expect(within(detail()).getByRole('heading',{name:/Estaleiro/})).toBeTruthy();
  // The same link works again after another choice.
  fireEvent.click(within(screen.getByRole('region',{name:'Instalações disponíveis'})).getByRole('button',{name:/Campo solar/}));expect(within(detail()).getByRole('heading',{name:'Campo solar'})).toBeTruthy();follow();expect(within(detail()).getByRole('heading',{name:/Estaleiro/})).toBeTruthy();
  // It is shown also when the list shows only other installations.
  fireEvent.click(screen.getByRole('button',{name:'Gerar recursos'}));expect(within(detail()).getByRole('heading',{name:'Extrator de ferrita'})).toBeTruthy();follow();expect(within(detail()).getByRole('heading',{name:/Estaleiro/})).toBeTruthy();
 });
 it('asks for energy only where the server does',()=>{
  empty();render(<MemoryRouter initialEntries={['/development?building=orbital_shipyard']}><DevelopmentView/></MemoryRouter>);expect(detail()).toHaveTextContent('de energia livre; há 0. O Campo solar dá mais.');expect(screen.getByRole('button',{name:/^Construir Estaleiro/})).toBeDisabled();cleanup();
  render(<MemoryRouter initialEntries={['/development?building=processor']}><DevelopmentView/></MemoryRouter>);expect(screen.getByRole('button',{name:/^Construir Processador/})).toBeEnabled();cleanup();
  empty({solar_field:1});installation('orbital_shipyard');expect(detail()).toHaveTextContent('de energia livre; há 0. O Campo solar dá mais.');
 });
 it('asks for free workers only where the server does, in the panel and in the list',()=>{
  const nobody=()=>{empty({solar_field:1});const s=mocks.context.state as State;s.population.available=0;s.capacities.energy_generation=20;};
  nobody();installation('orbital_shipyard');expect(detail()).toHaveTextContent('Precisa de 10 trabalhadores livres; há 0.');expect(screen.getByRole('button',{name:/^Construir Estaleiro/})).toBeDisabled();
  const tile=(name:RegExp)=>within(screen.getByRole('region',{name:'Instalações disponíveis'})).getByRole('button',{name});expect(tile(/^Estaleiro/)).toHaveTextContent('Trabalhadores insuficientes');cleanup();
  nobody();installation('processor');expect(screen.getByRole('button',{name:/^Construir Processador/})).toBeEnabled();expect(tile(/^Processador/)).toHaveTextContent('Pronto para construir');
 });
});
