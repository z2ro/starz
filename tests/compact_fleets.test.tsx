import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {MemoryRouter,Outlet,Route,Routes} from 'react-router-dom';
import {FleetsView} from '../frontend/src/views/FleetsView';
import {planetSnapshot} from './fixtures/planetIntegration';
import catalog from './fixtures/fleet-api-catalog.json';
const mock=vi.hoisted(()=>({api:vi.fn().mockResolvedValue({})}));
vi.mock('../frontend/src/api/client',()=>({apiRequest:mock.api}));
vi.mock('@tanstack/react-query',()=>({useQueryClient:()=>({invalidateQueries:vi.fn().mockResolvedValue({})}),useQuery:()=>({})}));
vi.mock('../frontend/src/components/ships/ShipPreview',()=>({ShipPreview:()=>null}));
const desktop=[window.innerWidth,window.innerHeight];const resize=(width:number,height:number)=>Object.assign(window,{innerWidth:width,innerHeight:height});
afterEach(()=>{cleanup();vi.clearAllMocks();resize(desktop[0],desktop[1]);});
function mount(returning=false,count=2,missions?:string[]){const state={...planetSnapshot()};const first=state.ships[0]??{id:'one',hull_id:'scout_hull',propulsion_id:'chemical',fuel_id:'ion_fuel',crew:3,mass:1,ready_at:0};state.ships=Array.from({length:count},(_,i)=>i?{...first,id:`ship${i}`}:first);state.fleets=state.ships.map((_,i)=>['first','second'][i]??`fleet${i}`).map((id,i)=>({id,name:id,ship_ids:[state.ships[i].id],status:'TRANSIT' as const,mission:returning?'RETURN':'MOVE',operation:missions?.[i],x:i,y:0,destination_x:i+1,destination_y:0,arrival_at:2000,departure_at:1000,eta:1000,propulsion:first.propulsion_id,mode:'NORMAL',fuel_cost:2}));const tree=(now:typeof state)=><MemoryRouter><Routes><Route element={<Outlet context={{state:now,catalog,activePlanetId:'owned',setFeedback:vi.fn()}}/>}><Route path="/" element={<FleetsView/>}/></Route></Routes></MemoryRouter>,shown=render(tree(state));
 /** The next answer of the server. */
 return {answer:()=>shown.rerender(tree({...state}))};}
it('recalls exactly the selected operation through the unchanged owned-planet endpoint',async()=>{mount();fireEvent.click(within(screen.getByRole('group',{name:'Operações'})).getAllByRole('button')[1]);fireEvent.click(screen.getByRole('button',{name:'Recolher frota'}));await waitFor(()=>expect(mock.api).toHaveBeenCalled());expect(mock.api.mock.calls[0][0]).toBe('/api/universe/recall');expect(JSON.parse(mock.api.mock.calls[0][1].body)).toEqual({planet_id:'owned',fleet_id:'second'});});
it('shows route, arrival and mode of the selected fleet in the panel',()=>{mount();const panel=screen.getByRole('region',{name:'Detalhe da frota'});expect(within(panel).getByRole('heading',{name:'Reposicionar'})).toBeTruthy();expect(within(panel).getByText('0:0')).toBeTruthy();expect(within(panel).getByText('1:0')).toBeTruthy();expect(within(panel).getByLabelText('Viagem')).toHaveTextContent('Normal');expect(screen.queryByText(/TRANSIT|NORMAL/)).toBeNull();});
it('keeps committed returns blocked and says why',()=>{mount(true);expect(screen.getByRole('button',{name:'Recolher frota'})).toBeDisabled();expect(screen.getByText('Já está voltando.')).toBeTruthy();expect(mock.api).not.toHaveBeenCalled();});
it('pages the fleet cards after eight',()=>{mount(false,9);const cards=()=>within(screen.getByRole('group',{name:'Operações'})).getAllByRole('button');expect(cards()).toHaveLength(8);fireEvent.click(screen.getByRole('button',{name:'Próxima página · Frotas'}));expect(cards()).toHaveLength(1);fireEvent.click(cards()[0]);fireEvent.click(screen.getByRole('button',{name:'Recolher frota'}));expect(JSON.parse(mock.api.mock.calls[0][1].body).fleet_id).toBe('fleet8');});
// jsdom applies no CSS, so it cannot tell whether the line is on the screen: Chromium checked that at 390x650 and 390x844.
it.each([[390,650,6],[390,844,2]])('names the mission and the route of the fleet that the button recalls on each page of the cards at %ix%i',async(width,height,pages)=>{resize(width,height);const {answer}=mount(false,6,['ATTACK','MOVE','SURVEY','TRANSPORT','RECON','REINFORCE']);const names=['Atacar','Reposicionar','Explorar sistema','Transportar recursos','Reconhecimento','Reforçar planeta'];
 for(let page=0;page<pages;page++){if(page)fireEvent.click(screen.getByRole('button',{name:'Próxima página · Frotas'}));const first=page*(pages===6?1:4);
  const pressed=within(screen.getByRole('group',{name:'Operações'})).getByRole('button',{pressed:true});expect(pressed).toHaveTextContent(names[first]);
  const target=screen.getByRole('group',{name:'Frota desta ordem'});expect(target).toHaveTextContent(names[first]);expect(target).toHaveTextContent(`${first}:0→${first+1}:0`);expect(target.closest('.content-pages')).toBeNull();
  const button=screen.getByRole('button',{name:'Recolher frota'});await waitFor(()=>expect(button).toBeEnabled());mock.api.mockClear();fireEvent.click(button);expect(JSON.parse(mock.api.mock.calls[0][1].body).fleet_id).toBe(['first','second'][first]??`fleet${first}`);
  // The button rests until the next state.
  await waitFor(()=>{answer();expect(button).toBeEnabled();});}});
it.each([['CORE_PICKUP','Coleta do núcleo'],['CORE_TRANSPORT','Transporte do núcleo'],['CORE_RETURN','Retorno do núcleo']])('gives %s its own name',(operation,name)=>{mount(false,1,[operation]);expect(screen.getByRole('heading',{name})).toBeTruthy();expect(screen.getByRole('button',{name:new RegExp(name)})).toBeTruthy();expect(screen.queryByText('Missão')).toBeNull();});
it('names the ship that a button of the panel opens in the full screen',async()=>{
 // No line fits in its page.
 const height=vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(40),box=vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockReturnValue({height:100,width:300,top:0,left:0,right:300,bottom:100,x:0,y:0,toJSON:()=>({})});
 try{mount();fireEvent.click(within(screen.getByRole('group',{name:'Operações'})).getAllByRole('button')[1]);expect(await within(screen.getByLabelText('Dados da frota')).findByRole('button',{name:/^Abrir .+ · ship1 em tela cheia →$/,hidden:true})).toBeInTheDocument();}
 finally{height.mockRestore();box.mockRestore();}
});
const fleetless=(yard:number)=>{const state=planetSnapshot();state.ships=[];state.fleets=[];state.districts={...state.districts,orbital_shipyard:yard};render(<MemoryRouter><Routes><Route element={<Outlet context={{state,catalog,activePlanetId:'owned'}}/>}><Route path="/" element={<FleetsView/>}/></Route></Routes></MemoryRouter>);};
it('sends a player without a shipyard to build it first',()=>{
 fleetless(0);expect(screen.getByText('Construa primeiro o Estaleiro orbital, em Instalações.')).toBeVisible();expect(screen.getByRole('link',{name:'Abrir Instalações'})).toHaveAttribute('href','/development?building=orbital_shipyard');expect(screen.queryByText(/Construa uma Horizon/)).toBeNull();
});
it('sends a player with a shipyard to build the first ship',()=>{fleetless(1);expect(screen.getByRole('link',{name:'Construir minha primeira nave'})).toHaveAttribute('href','/shipyard');expect(screen.queryByText(/Construa primeiro/)).toBeNull();});
it('names a ship without data that a button opens in the full screen',async()=>{
 const height=vi.spyOn(HTMLElement.prototype,'clientHeight','get').mockReturnValue(40),box=vi.spyOn(HTMLElement.prototype,'getBoundingClientRect').mockReturnValue({height:100,width:300,top:0,left:0,right:300,bottom:100,x:0,y:0,toJSON:()=>({})});
 try{const state=planetSnapshot();state.ships=[];state.fleets=[{id:'f',name:'f',ship_ids:['abcdef0123'],status:'TRANSIT',mission:'MOVE',operation:'MOVE',x:0,y:0,destination_x:1,destination_y:0,eta:1,propulsion:'chemical_drive',mode:'NORMAL',fuel_cost:0,fuel_reserve:0,departure_at:0,arrival_at:9e9} as never];
  render(<MemoryRouter><Routes><Route element={<Outlet context={{state,catalog,activePlanetId:'owned'}}/>}><Route path="/" element={<FleetsView/>}/></Route></Routes></MemoryRouter>);
  expect(await within(screen.getByLabelText('Dados da frota')).findByRole('button',{name:'Abrir nave abcdef01 em tela cheia →',hidden:true})).toBeInTheDocument();
 }finally{height.mockRestore();box.mockRestore();}
});
