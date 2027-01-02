import {afterEach,expect,it} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {BattleDetails} from '../frontend/src/universe/BattleDetails';
import type {BattleReport} from '../frontend/src/universe/defenseTypes';
import catalog from './fixtures/fleet-api-catalog.json';
afterEach(cleanup);
it('reports exceptional before/after integrity separately from empty conventional fleets and actual subsystem damage',()=>{
 const stellar={id:'stellar-unit',kind:'stellar' as const,type:'stargrave' as const,hp:100,shield:80};
 const side={shots:1,hull_damage:20,shield_absorbed:60,losses:{}};
 const battle:BattleReport={kind:'fleet',planet_id:'own-orbit',at:100,outcome:'attacker',attacking_fleet_before:[],attacking_fleet_after:[],defending_fleet_before:[],defending_fleet_after:[],attacker_stellar_before:[stellar],attacker_stellar_after:[{...stellar,hp:80,shield:20}],defender_stellar_before:[{...stellar,id:'enemy-unit',hp:50,shield:0}],defender_stellar_after:[],rounds:[{round:1,attacker:{...side,subsystem_damage:12.5},defender:{...side,subsystem_damage:7}}],defenses_before:[],defenses_after:[],ammunition_after:{},loot:{}};
 render(<BattleDetails battle={battle} catalog={catalog}/>);fireEvent.click(screen.getByRole('button'));
 const attacker=screen.getByRole('heading',{name:'Stargrave atacante'}).parentElement!;
 expect(within(attacker).getByText(/Antes: Stargrave stellar-.*casco 100 HP.*escudo 80/)).toBeTruthy();
 expect(within(attacker).getByText(/Depois: Stargrave stellar-.*casco 80 HP.*escudo 20/)).toBeTruthy();
 expect(within(attacker).queryByText(/nenhuma unidade/)).toBeNull();
 const defender=screen.getByRole('heading',{name:'Stargrave defensora'}).parentElement!;
 expect(within(defender).getByText('Depois: nenhuma unidade.')).toBeTruthy();
 expect(screen.getByText('Atacante: 12,5 de dano em subsistemas.')).toBeTruthy();
 expect(screen.getByText('Defensor: 7 de dano em subsistemas.')).toBeTruthy();
 expect(screen.getByText(/Frota atacante convencional: nenhuma/)).toBeTruthy();
});
it('says each subsystem that was aimed at once, with the number of shots',()=>{
 const side={shots:16,hull_damage:0,shield_absorbed:0,losses:{}},shot=(target_subsystem?:string)=>({redirected:false,target_subsystem});
 const battle:BattleReport={kind:'fleet',planet_id:'p',at:100,outcome:'draw',defenses_before:[],defenses_after:[],ammunition_after:{},loot:{},rounds:[{round:1,attacker:side,defender:side,targeting:{attacker:{doctrine:'balanced',shots:[...Array(15).fill(shot('weapons')),shot('control'),shot()]},defender:{doctrine:'balanced',shots:[shot()]}}}]};
 render(<BattleDetails battle={battle} catalog={catalog}/>);fireEvent.click(screen.getByRole('button'));
 const line=screen.getByText(/^Atacante · doutrina/).textContent!;expect(line).toContain(' · 15 disparos no subsistema Armamentos · 1 disparo no subsistema Controle.');
 expect(line.match(/Armamentos/g)).toHaveLength(1);expect(screen.getByText(/^Defensor · doutrina/).textContent).not.toContain('subsistema');
});
it.each([[1,0,'1 míssil · 0 interceptados'],[2,1,'2 mísseis · 1 interceptado ']])('counts %i missiles and %i stopped in the right number',(incoming,intercepted,text)=>{
 render(<BattleDetails battle={{kind:'missile',at:0,planet_id:'p',attacker:'a',defender:'b',outcome:'resolved',incoming,intercepted,defenses_before:[],defenses_after:[],ammunition_after:{},loot:{}} as BattleReport} catalog={catalog}/>);fireEvent.click(screen.getByRole('button'));
 expect(document.body.textContent).toContain(text);
});
it.each([[0,'0 tiros recebidos','0 disparos redirecionados'],[1,'1 tiro recebido','1 disparo redirecionado'],[2,'2 tiros recebidos','2 disparos redirecionados']])('counts %i shots of a round in the right number',(n,received,redirected)=>{
 const side={shots:n,hull_damage:n,shield_absorbed:n,subsystem_damage:n,losses:{}},aim={doctrine:'balanced' as const,shots:Array(n).fill({redirected:true})};
 render(<BattleDetails battle={{kind:'fleet',planet_id:'p',at:100,outcome:'draw',defenses_before:[],defenses_after:[],ammunition_after:{},loot:{},rounds:[{round:1,attacker:side,defender:side,targeting:{attacker:aim,defender:aim}}]}} catalog={catalog}/>);fireEvent.click(screen.getByRole('button'));
 for(const who of ['Atacante','Defensor']){
  expect(document.body.textContent).toContain(`${who}: ${received} · ${n} de dano absorvido · ${n} de dano no casco.`);expect(document.body.textContent).toContain(`${who}: ${n} de dano em subsistemas.`);
  expect(screen.getByText(new RegExp(`^${who} · doutrina`)).textContent).toContain(` · ${redirected} por escolta`);
 }
});
