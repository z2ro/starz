import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MemoryRouter,Outlet,Route,Routes} from 'react-router-dom';
import {DefenseView} from '../frontend/src/universe/DefenseView';
import {planetSnapshot} from './fixtures/planetIntegration';
import catalogFixture from './fixtures/fleet-api-catalog.json';
import type {Catalog,State} from '../frontend/src/types/game';
import type {DefenseDesign,DefenseStatus} from '../frontend/src/universe/defenseTypes';
const mock=vi.hoisted(()=>({data:{} as {defenses?:DefenseStatus;players:[]},api:vi.fn().mockResolvedValue({}),invalidate:vi.fn().mockResolvedValue({})}));
vi.mock('../frontend/src/universe/useUniverse',()=>({useUniverse:()=>({data:mock.data,isFetching:false})}));
vi.mock('../frontend/src/api/client',()=>({apiRequest:mock.api}));
vi.mock('@tanstack/react-query',()=>({useQueryClient:()=>({invalidateQueries:mock.invalidate})}));
afterEach(()=>{cleanup();vi.clearAllMocks();});
const names=['Canhão de defesa pontual','Bateria orbital de mísseis','Canhão eletromagnético pesado','Gerador de escudo planetário','Plataforma orbital de defesa','Sistema de interceptação de mísseis'];
function mount(blocked=false,speed?:number,defenses:Partial<DefenseStatus>={},more:DefenseDesign[]=[],capacities:Partial<State['capacities']>={}){const state=planetSnapshot();Object.assign(state.capacities,capacities);state.speed=speed;state.stocks={refined_alloy:1000,components:1000};const defs:DefenseDesign[]=names.map((name,i)=>({id:i===0?'point_defense':`defense_${i}`,name,description:'Defesa real',category:'Defense',cost:{refined_alloy:18,components:6},requires:['naval_doctrine'],kind:'structure',duration:30,industrial_requirement:1,level_requires:{},hull_points:100,damage:12,shield:0,energy_consumption:1,workforce:1,modifiers:{light:2},ammunition:null,missile_range:0})).concat(more as never[]) as DefenseDesign[];const catalog:Catalog={...catalogFixture,defenses:defs};mock.data={players:[],defenses:{inventory:{units:[],queue:[],ammunition:{}},options:defs.map(d=>({id:d.id,count:1,cost:d.cost,duration:30,requirements:blocked?['Doutrina naval: nível 1']:[]})),repairs:[],operational:1,battles:[],strikes:[],...defenses}};
 render(<MemoryRouter><Routes><Route element={<Outlet context={{state,catalog,activePlanetId:'owned-planet',setFeedback:vi.fn()}}/>}><Route path="/" element={<DefenseView/>}/></Route></Routes></MemoryRouter>);}
it('shows all six structures and submits a real batch for the selected planet',async()=>{mount();for(const name of names)expect(screen.getAllByText(name).length).toBeGreaterThan(0);fireEvent.change(screen.getByLabelText('Quantidade'),{target:{value:'2'}});fireEvent.click(screen.getByRole('button',{name:'Construir defesa'}));await waitFor(()=>expect(mock.api).toHaveBeenCalled());expect(JSON.parse(mock.api.mock.calls[0][1].body)).toEqual({planet_id:'owned-planet',id:'point_defense',count:2});});
it('keeps unmet technology visible and blocks unauthorized construction at the UI',()=>{mount(true);expect(screen.getAllByText('Doutrina naval: nível 1')[0]).toBeTruthy();expect(screen.getByRole('button',{name:'Construir defesa'})).toBeDisabled();expect(mock.api).not.toHaveBeenCalled();});
it.each([[1,'Duração: 1min ·'],[60,'Duração: 1s ·'],[undefined,'Duração: 1min ·']])('says the time of two structures at the speed %s of the universe',(speed,text)=>{mount(false,speed);fireEvent.change(screen.getByLabelText('Quantidade'),{target:{value:'2'}});expect(screen.getByText(/^Duração:/)).toHaveTextContent(text);});
it.each([[0,'0 UNIDADES','0 disponíveis','0 mísseis'],[1,'1 UNIDADE','1 disponível','1 míssil'],[2,'2 UNIDADES','2 disponíveis','2 mísseis']])('counts %i in the right number',(n,units,free,salvo)=>{
 mount(false,1,{inventory:{units:Array.from({length:n},(_,i)=>({id:`u${i}`,type:'point_defense',hp:100})),queue:[],ammunition:{strategic_missile:n}},strikes:[{id:'s',target:'owned-planet',count:n,due_at:0}]} as unknown as Partial<DefenseStatus>);
 expect(screen.getByText(`ESTRUTURA · ${units}`)).toBeTruthy();expect(screen.getByText(`Mísseis estratégicos · ${free}`)).toBeTruthy();
 fireEvent.change(screen.getByLabelText('Salva (1–50)'),{target:{value:String(n)}});expect(screen.getByText(`Confirmar lançamento de ${salvo}`)).toBeTruthy();expect(screen.getByText(new RegExp(`Entrada · ${salvo} ·`))).toBeTruthy();
});
it.each([[0,'equipes livres','unidades','munições','armazenados'],[1,'equipe livre','unidade','munição','armazenado'],[2,'equipes livres','unidades','munições','armazenados']])('counts %i in the right number in the head, the overview and the catalogue',(n,teams,units,rounds,stored)=>{
 const missile={id:'strategic_missile',name:'Míssil',description:'',category:'Defense',cost:{},requires:[],kind:'ammunition',duration:30,industrial_requirement:1,level_requires:{},hull_points:0,damage:0,shield:0,energy_consumption:0,workforce:0,modifiers:{},ammunition:null,missile_range:0} as DefenseDesign;
 mount(false,1,{inventory:{units:Array.from({length:n},(_,i)=>({id:`u${i}`,type:'point_defense',hp:1,charge:1})),queue:[],ammunition:{strategic_missile:n}}} as unknown as Partial<DefenseStatus>,[missile],{construction_slots_available:n,energy_generation:n,energy_consumption:0});
 expect(document.querySelector('.defense-context summary')).toHaveTextContent(`· ${n} ${teams} ·`);
 expect([...screen.getByLabelText('Prontidão defensiva').children].map(part=>part.textContent)).toEqual([`${n} ${units}`,`${n} HP`,`${n} de escudo`,`${n} ${rounds}`,`${n} de energia livre`]);
 expect(screen.getByRole('button',{name:`${names[0]}, ${n} ${units}, disponível`})).toBeTruthy();expect(screen.getByRole('button',{name:new RegExp(`^Míssil, ${n} ${stored}, `)})).toBeTruthy();
});
