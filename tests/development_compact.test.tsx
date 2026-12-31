import {afterEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {planetSnapshot} from './fixtures/planetIntegration';
import rawCatalog from './fixtures/fleet-api-catalog.json';
import type {Catalog} from '../frontend/src/types/game';

const mocks=vi.hoisted(()=>({context:{} as Record<string,unknown>,universe:{} as Record<string,unknown>}));
vi.mock('react-router-dom',async importOriginal=>({...await importOriginal<typeof import('react-router-dom')>(),useOutletContext:()=>mocks.context}));
vi.mock('../frontend/src/universe/useUniverse',()=>({useUniverse:()=>mocks.universe}));
vi.mock('@tanstack/react-query',()=>({useQueryClient:()=>({invalidateQueries:vi.fn()})}));
vi.mock('../frontend/src/pixel-command/ContentPages',()=>({ContentPages:({children}:{children:React.ReactNode})=><div>{children}</div>}));
import {DevelopmentView} from '../frontend/src/universe/DevelopmentView';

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
 fireEvent.click(screen.getByRole('button',{name:'Construir Campo solar'}));
 expect(execute).toHaveBeenCalledWith('build',{id:'solar_field',planet_id:'planet-test'});
 cleanup();state.stocks={raw_ore:0};execute.mockClear();
 render(<MemoryRouter><DevelopmentView/></MemoryRouter>);
 expect((screen.getByRole('button',{name:/Construir Extrator/}) as HTMLButtonElement).disabled).toBe(true);
 expect(within(screen.getByRole('region',{name:'Detalhe da instalação'})).getByText(/Recursos insuficientes:/)).toBeTruthy();
 expect(execute).not.toHaveBeenCalled();
});
it('shows the four concept artworks for the selected installation and keeps other icons',()=>{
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
 for(const [id,file] of Object.entries({ore_extractor:'ferrite_extractor.webp',civil_district:'civil_district.webp',research_lab:'planetary_research_center.webp',orbital_shipyard:'orbital_shipyard.webp'})){
  const item=districts.find(d=>d.id===id)!;
  const button=within(list).getByRole('button',{name:new RegExp(item.name)});
  expect(button.querySelector('.installation-art')?.getAttribute('data-building')).toBe(id);
  expect(button.querySelector('.installation-art')?.getAttribute('src')).toContain(file);
  fireEvent.click(button);
  expect(screen.getByRole('region',{name:'Detalhe da instalação'}).querySelector('.installation-art')?.getAttribute('data-building')).toBe(id);
  expect(!!screen.getByRole('region',{name:'Detalhe da instalação'}).querySelector('.extractor-animation')).toBe(id==='ore_extractor');
 }
 expect(within(list).getByRole('button',{name:/Campo solar/}).querySelector('.installation-art')).toBeNull();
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
 const show=(stocks:Record<string,number>,level=0)=>{
  const state=planetSnapshot();state.population={total:100,available:100,capacity:200};state.stocks=stocks;state.empire_levels={recruitment:level};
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
});
