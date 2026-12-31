vi.mock('../frontend/src/universe/stellar',async importOriginal=>({...await importOriginal<typeof import('../frontend/src/universe/stellar')>(),useStellar:()=>({data:{projects:[],modules:[],units:[],contacts:[],module_cargo:50}})}));
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MemoryRouter,Outlet,Route,Routes} from 'react-router-dom';
import {OperationsView} from '../frontend/src/universe/OperationsView';
import {planetSnapshot} from './fixtures/planetIntegration';
import catalog from './fixtures/fleet-api-catalog.json';
const mock=vi.hoisted(()=>({api:vi.fn().mockResolvedValue({}),players:[] as {id:string;name:string;self:boolean;planets:never[];protected_until?:number|null;relation:{status:string;proposal:string|null}}[]}));
vi.mock('../frontend/src/api/client',()=>({apiRequest:mock.api}));
vi.mock('@tanstack/react-query',()=>({useQuery:()=>({data:{players:mock.players,market:[],reports:[],missions:[]}}),useQueryClient:()=>({invalidateQueries:vi.fn().mockResolvedValue({})})}));
afterEach(()=>{cleanup();vi.clearAllMocks();});
const neutral:typeof mock.players=[{id:'other',name:'Outro império',self:false,planets:[],relation:{status:'neutral',proposal:null}}];
function mount(players=neutral){mock.players=players;const state={...planetSnapshot()};render(<MemoryRouter initialEntries={['/relations']}><Routes><Route element={<Outlet context={{state,catalog,activePlanetId:'owned',setFeedback:vi.fn()}}/>}><Route path="/relations" element={<OperationsView/>}/></Route></Routes></MemoryRouter>);}
it('uses the existing diplomatic intent and ownership payload after explicit confirmation',async()=>{mount();fireEvent.change(screen.getByRole('combobox',{name:'Ordem para Outro império'}),{target:{value:'war'}});expect(mock.api).not.toHaveBeenCalled();fireEvent.click(screen.getByRole('button',{name:'Declarar guerra'}));await waitFor(()=>expect(mock.api).toHaveBeenCalled());expect(mock.api.mock.calls[0][0]).toBe('/api/universe/diplomacy');expect(JSON.parse(mock.api.mock.calls[0][1].body)).toEqual({planet_id:'owned',target:'other',intent:'war'});});
it('does not allow accepting a nonexistent proposal',()=>{mount();fireEvent.change(screen.getByRole('combobox',{name:'Ordem para Outro império'}),{target:{value:'accept'}});expect(screen.getByRole('button',{name:'Aceitar aliança'})).toBeDisabled();expect(mock.api).not.toHaveBeenCalled();});
it('explains an empty diplomatic universe',()=>{mount([]);expect(screen.getByText('Nenhum outro império conhecido neste universo.')).toBeTruthy();});
const until=Date.UTC(2027,0,8,15)/1000;
const orders=()=>[...screen.getByRole<HTMLSelectElement>('combobox',{name:'Ordem para Outro império'}).options].map(option=>option.value);
function mountProtected(own:number|null,other:number|null){const relation={status:'neutral',proposal:null};mount([{id:'me',name:'Meu império',self:true,planets:[],protected_until:own,relation},{id:'other',name:'Outro império',self:false,planets:[],protected_until:other,relation}]);}
it('shows until when another empire is protected and offers no war against it',()=>{mountProtected(null,until);expect(screen.getByText(/Sob proteção de iniciante até 08\/01\/2027/)).toBeTruthy();expect(orders()).toEqual(['propose','accept','neutral']);expect(screen.queryByText(/Ninguém pode declarar guerra contra você/)).toBeNull();});
it('warns a protected commander before the first war and sends it only after the confirmation',async()=>{
 mountProtected(until,null);
 expect(screen.getByText(/Proteção de iniciante até 08\/01\/2027/)).toBeTruthy();
 const choose=()=>{fireEvent.change(screen.getByRole('combobox',{name:'Ordem para Outro império'}),{target:{value:'war'}});fireEvent.click(screen.getByRole('button',{name:'Declarar guerra'}));};
 choose();
 expect(screen.getByRole('alert').textContent).toContain('encerra a sua proteção');
 fireEvent.click(screen.getByRole('button',{name:'Manter proteção'}));
 expect(screen.queryByRole('alert')).toBeNull();expect(mock.api).not.toHaveBeenCalled();
 choose();
 fireEvent.click(screen.getByRole('button',{name:'Encerrar proteção e declarar guerra'}));
 await waitFor(()=>expect(mock.api).toHaveBeenCalledTimes(1));
 expect(JSON.parse(mock.api.mock.calls[0][1].body)).toEqual({planet_id:'owned',target:'other',intent:'war'});
});
