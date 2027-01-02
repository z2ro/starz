import { afterEach,describe,expect,it,vi } from 'vitest';
import { act,cleanup,fireEvent,render,screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ReturnSummary } from '../frontend/src/universe/ReturnSummary';
import { changesSince,shortage,visitSnapshot,type Visit } from '../frontend/src/universe/experience';
import { planetSnapshot } from './fixtures/planetIntegration';
import { label } from '../frontend/src/app/format';
import rawCatalog from './fixtures/fleet-api-catalog.json';
import type { Catalog,State } from '../frontend/src/types/game';
const state=()=>({...planetSnapshot(),empire_levels:{}} as State);
const catalog=rawCatalog as Catalog;
const texts=(before:Visit,s:State)=>changesSince(before,s,catalog).map(news=>news.text);
afterEach(()=>{localStorage.clear();});
it('reports actual completions and does not mix planet development',()=>{
 const s=state();s.empire_levels={energy_engineering:0};const visit=visitSnapshot(s);
 s.empire_levels.energy_engineering=1;s.districts.ore_extractor=(s.districts.ore_extractor??0)+1;
 let changes=texts(visit,s);expect(changes.some(x=>x.includes('Pesquisa concluída'))).toBe(true);expect(changes.some(x=>x.includes('Instalação concluída'))).toBe(true);
 s.active_planet={id:'different-world',home:false,planet_index:0};changes=texts(visit,s);
 expect(changes.some(x=>x.includes('Instalação concluída'))).toBe(false);
});
it('shows precise shortages using local stock',()=>{expect(shortage({components:4},{components:10,raw_ore:2})).toEqual([{id:'components',missing:6},{id:'raw_ore',missing:2}]);});

it('reports real completed ship assembly and new private notices',()=>{const s=state();const now=Date.now()/1000;s.observed_at=now;s.ships=[{id:'ship-a',hull_id:'scout_hull',ready_at:now+5,crew:3,mass:10,propulsion_id:'chemical_drive',fuel_id:'ion_fuel'}];const before=visitSnapshot(s);s.observed_at=now+10;s.notices=['Uma carga foi entregue.'];const found=texts(before,s);expect(found.some(x=>x.startsWith('Nave pronta:'))).toBe(true);expect(found).toContain('Uma carga foi entregue.');});
it('announces actual unlocks without inventing a completed technology',()=>{const s=state();const before=visitSnapshot(s);s.unlocked_content.push('nuclear_drive');expect(texts(before,s).some(x=>x.startsWith('Novo desbloqueio:'))).toBe(true);expect(texts(before,s).some(x=>x.startsWith('Pesquisa concluída:'))).toBe(false);});

describe('the news of a ship that is ready',()=>{
 const NOW=1_800_000_000,ready=NOW+20;
 const at=(seconds:number,ships=[ready])=>({...state(),observed_at:NOW+seconds,ships:ships.map((ready_at,i)=>({id:`ship-${i}`,hull_id:'scout_hull',ready_at,crew:3,mass:10,propulsion_id:'chemical_drive',fuel_id:'ion_fuel'}))} as State);
 const summary=(s:State)=><MemoryRouter><ReturnSummary state={s} catalog={catalog} empireId="e"/></MemoryRouter>,button=()=>screen.queryByRole('button',{name:/^Novidades do império|^Enquanto você estava fora/});
 afterEach(()=>{cleanup();vi.useRealTimers();});
 describe.each([['right',0],['an hour behind',-3600],['an hour ahead',3600]])('with the clock of the browser %s',(_,off)=>{
  const clock=(seconds:number)=>vi.setSystemTime((NOW+seconds+off)*1000);
  it('comes once, and not again after it was read',()=>{
   vi.useFakeTimers({toFake:['Date']});clock(0);const shown=render(summary(at(0)));clock(15);shown.rerender(summary(at(15)));expect(button()).toBeNull();
   clock(30);shown.rerender(summary(at(30)));expect(button()).toHaveTextContent('Novidades do império · 1');fireEvent.click(button()!);expect(screen.getByText(`Nave pronta: ${label(catalog,'scout_hull')}.`)).toBeTruthy();
   fireEvent.click(screen.getByRole('button',{name:'Marcar como lido'}));clock(45);shown.rerender(summary(at(45)));expect(button()).toBeNull();
  });
  it('comes to a page that was closed in between',()=>{
   vi.useFakeTimers({toFake:['Date']});clock(0);const first=render(summary(at(0)));clock(10);act(()=>void window.dispatchEvent(new Event('pagehide')));first.unmount();
   clock(30);render(summary(at(30)));expect(button()).toBeTruthy();
  });
 });
 it('is not lost when the ship is ready between an answer and its drawing, or before the page is closed',()=>{
  vi.useFakeTimers({toFake:['Date']});
  // The answer of second 15 is drawn at second 21: the ship was ready at second 20.
  vi.setSystemTime((NOW+21)*1000);let shown=render(summary(at(15)));vi.setSystemTime((NOW+30)*1000);shown.rerender(summary(at(30)));expect(button()).toBeTruthy();shown.unmount();localStorage.clear();
  vi.setSystemTime((NOW+15)*1000);shown=render(summary(at(15)));vi.setSystemTime((NOW+25)*1000);shown.unmount();vi.setSystemTime((NOW+40)*1000);render(summary(at(40)));expect(button()).toBeTruthy();
 });
 it('tells of a ship that was ordered and made between two answers',()=>{
  const shown=render(summary(at(0,[])));shown.rerender(summary(at(30)));expect(button()).toBeTruthy();
 });
 it('says "Enquanto você estava fora" by the clock of the server',()=>{
  vi.useFakeTimers({toFake:['Date']});vi.setSystemTime((NOW+3600)*1000);const first=render(summary(at(15)));first.rerender(summary(at(25)));expect(button()).toHaveTextContent(/^Novidades do império/);first.unmount();localStorage.setItem('starz.last-visit.v1.e',JSON.stringify(visitSnapshot(at(0))));
  render(summary(at(600)));expect(button()).toHaveTextContent(/^Enquanto você estava fora/);
 });
});

describe('the news of an empire with two planets',()=>{
 const NOW=1_800_000_000,ship=(ready:number,i=0)=>({id:`ship-${i}`,hull_id:'scout_hull',ready_at:NOW+ready,crew:3,mass:10,propulsion_id:'chemical_drive',fuel_id:'ion_fuel'});
 /** The answer of the server for one planet at one moment. */
 const at=(seconds:number,planet:'home'|'colony',change:Partial<State>={})=>({...state(),observed_at:NOW+seconds,active_planet:{id:planet,home:planet==='home',planet_index:0},districts:{ore_extractor:1},ships:[],fleets:[],notices:[],unlocked_content:[],empire_levels:{energy_engineering:0},...change} as State);
 const summary=(s:State)=><MemoryRouter><ReturnSummary state={s} catalog={catalog} empireId="e"/></MemoryRouter>,button=()=>screen.queryByRole('button',{name:/^Novidades do império|^Enquanto você estava fora/});
 const lines=()=>{if(!screen.queryByRole('dialog'))fireEvent.click(button()!);return [...screen.getByRole('dialog').querySelectorAll('p')].map(p=>p.textContent!).filter(text=>!text.startsWith('Variação'));},read=()=>fireEvent.click(screen.getByRole('button',{name:'Marcar como lido'}));
 const horizon=label(catalog,'scout_hull'),extractor=label(catalog,'ore_extractor'),flight=(status:string)=>[{...planetSnapshot().fleets[0],id:'f',x:7,y:7,status}] as State['fleets'];
 afterEach(cleanup);
 // What an answer says before and after something happens at second 20.
 it.each<[string,Partial<State>,Partial<State>,string]>([
  ['a ship',{ships:[ship(20)]},{ships:[ship(20)]},`Nave pronta: ${horizon}.`],
  ['a research',{},{empire_levels:{energy_engineering:1}},`Pesquisa concluída: ${label(catalog,'energy_engineering')} · nível 1.`],
  ['an unlock',{},{unlocked_content:['nuclear_drive']},`Novo desbloqueio: ${label(catalog,'nuclear_drive')}.`],
  ['a mission',{fleets:flight('TRANSIT')},{fleets:flight('ARRIVED')},'Frota chegou ao sistema 7:7.'],
  ['a report',{},{notices:['Uma carga foi entregue.']},'Uma carga foi entregue.'],
 ])('tell of %s once, whatever older answer of the other planet is drawn in between',(_,before,after,text)=>{
  const shown=render(summary(at(0,'home',before))),draw=(s:State)=>shown.rerender(summary(s)),colony=at(5,'colony',before),home=at(30,'home',after);
  draw(colony);draw(at(10,'home',before));expect(button()).toBeNull();
  draw(home);expect(button()).toHaveTextContent(/· 1$/);expect(lines()).toEqual([text]);read();expect(button()).toBeNull();
  // The kept answer of the colony, then the fresh one; the same at home; and the page is closed on a kept answer.
  draw(colony);expect(button()).toBeNull();draw(at(40,'colony',after));expect(button()).toBeNull();draw(home);expect(button()).toBeNull();draw(at(50,'home',after));expect(button()).toBeNull();
  draw(at(40,'colony',after));shown.unmount();render(summary(at(60,'home',after)));expect(button()).toBeNull();
 });
 it('tell once of a building on the planet that was not looked at, also after a long time and a closed page',()=>{
  const built={districts:{ore_extractor:2}},text=`Instalação concluída: ${extractor} · nível 2.`;
  let shown=render(summary(at(0,'colony')));for(const second of [10,20,9000])shown.rerender(summary(at(second,'home')));
  shown.rerender(summary(at(0,'colony')));expect(button()).toBeNull();shown.rerender(summary(at(9010,'colony',built)));expect(lines()).toEqual([text]);read();
  shown.rerender(summary(at(9000,'home')));shown.rerender(summary(at(9020,'home')));shown.rerender(summary(at(9010,'colony',built)));shown.rerender(summary(at(9030,'colony',built)));expect(button()).toBeNull();
  shown.rerender(summary(at(9040,'home')));shown.unmount();shown=render(summary(at(9900,'home')));expect(button()).toBeNull();
  shown.rerender(summary(at(9910,'colony',{districts:{ore_extractor:3}})));expect(lines()).toEqual([`Instalação concluída: ${extractor} · nível 3.`]);
 });
 it('stand in one order, the newest first, and in the order of the server within a second',()=>{
  const research=label(catalog,'energy_engineering'),shown=render(summary(at(0,'home',{ships:[ship(25)],fleets:flight('TRANSIT')})));
  const fleets=flight('ARRIVED').map(f=>({...f,arrival_at:NOW+10})),after={ships:[ship(25)],fleets,districts:{ore_extractor:2},empire_levels:{energy_engineering:1}};
  shown.rerender(summary(at(40,'home',{...after,notices:['Último.','Segundo.','Primeiro.',`Construção concluída: ${extractor}.`,`Pesquisa concluída: ${research}.`],notice_times:[30,20.2,20.9,15,5].map(s=>NOW+s)})));
  const first=['Último.',`Nave pronta: ${horizon}.`,'Segundo.','Primeiro.',`Instalação concluída: ${extractor} · nível 2.`,'Frota chegou ao sistema 7:7.',`Pesquisa concluída: ${research} · nível 1.`];
  expect(lines()).toEqual(first);
  // News that come later in the page, one of them older than what is shown, and one that is there already.
  shown.rerender(summary(at(60,'home',{...after,ships:[ship(25),ship(50,1)],notices:['Novo.','Antigo.'],notice_times:[NOW+55,NOW+12]})));
  expect(lines()).toEqual(['Novo.',`2 naves prontas: ${horizon}.`,'Último.','Segundo.','Primeiro.',`Instalação concluída: ${extractor} · nível 2.`,'Antigo.','Frota chegou ao sistema 7:7.',`Pesquisa concluída: ${research} · nível 1.`]);
 });
 it('take a research whose notice is gone for as old as the oldest notice',()=>{
  const shown=render(summary(at(0,'home',{ships:[ship(20)]})));
  shown.rerender(summary(at(40,'home',{ships:[ship(20)],empire_levels:{energy_engineering:1},notices:['Último.','Primeiro.'],notice_times:[NOW+30,NOW+10]})));
  expect(lines()).toEqual(['Último.',`Nave pronta: ${horizon}.`,`Pesquisa concluída: ${label(catalog,'energy_engineering')} · nível 1.`,'Primeiro.']);
 });
 it('put an unlock beside the research that gave it',()=>{
  const tech=catalog.technologies.find(t=>t.unlocks.length)!,id=tech.unlocks[0],before={empire_levels:{[tech.id]:0}},shown=render(summary(at(0,'home',before)));
  shown.rerender(summary(at(40,'home',{empire_levels:{[tech.id]:1},unlocked_content:[id],notices:['Depois.',`Pesquisa concluída: ${tech.name}.`],notice_times:[NOW+30,NOW+5]})));
  expect(lines()).toEqual(['Depois.',`Pesquisa concluída: ${tech.name} · nível 1.`,`Novo desbloqueio: ${label(catalog,id)}.`]);
 });
 it('say nothing of the buildings of a planet that is seen for the first time',()=>{const shown=render(summary(at(0,'home')));shown.rerender(summary(at(10,'colony',{districts:{ore_extractor:4}})));expect(button()).toBeNull();});
 it('count two ships of one model as two, when they are ready together or one after the other',()=>{
  const ships=[ship(20,1),ship(20,2),ship(40,3)],shown=render(summary(at(0,'home',{ships})));
  shown.rerender(summary(at(30,'home',{ships})));expect(button()).toHaveTextContent(/· 2$/);expect(lines()).toEqual([`2 naves prontas: ${horizon}.`]);
  shown.rerender(summary(at(45,'home',{ships})));expect(button()).toHaveTextContent(/· 3$/);expect(lines()).toEqual([`3 naves prontas: ${horizon}.`]);
 });
 it('count the same work on two planets as two',()=>{
  const built={districts:{ore_extractor:2}},shown=render(summary(at(0,'home')));shown.rerender(summary(at(5,'colony')));shown.rerender(summary(at(30,'home',built)));shown.rerender(summary(at(35,'colony',built)));
  expect(button()).toHaveTextContent(/· 2$/);expect(lines()).toEqual([`Instalação concluída: ${extractor} · nível 2. (2 vezes)`]);
 });
 it('do not bring back what was read, nor their window, with the next one',()=>{
  const ships=[ship(20)],shown=render(summary(at(0,'home',{ships})));shown.rerender(summary(at(30,'home',{ships})));lines();read();
  shown.rerender(summary(at(45,'home',{ships,notices:['Uma carga foi entregue.']})));expect(screen.queryByRole('dialog')).toBeNull();expect(button()).toHaveTextContent(/· 1$/);expect(lines()).toEqual(['Uma carga foi entregue.']);
 });
 it('go on from a visit that an older version saved with a clock that was ahead',()=>{
  const {worlds,...old}=visitSnapshot(at(0,'home'));localStorage.setItem('starz.last-visit.v1.e',JSON.stringify({...old,at:NOW+3600,districts:worlds!.home}));
  const shown=render(summary(at(60,'home',{districts:{ore_extractor:2}})));expect(lines()).toEqual([`Instalação concluída: ${extractor} · nível 2.`]);read();
  shown.rerender(summary(at(75,'home',{districts:{ore_extractor:2},ships:[ship(70)]})));expect(lines()).toEqual([`Nave pronta: ${horizon}.`]);
 });
});

it('shows no internal name of something that the catalogue does not have',()=>{expect(label(catalog,'scout_hull')).toBe('Horizon');expect(label(catalog,'secret_thing')).toBe('Item não identificado');});
