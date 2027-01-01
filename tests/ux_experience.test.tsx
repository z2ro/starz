import { afterEach,describe,expect,it,vi } from 'vitest';
import { act,cleanup,fireEvent,render,screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ReturnSummary } from '../frontend/src/universe/ReturnSummary';
import { changesSince,shortage,visitSnapshot } from '../frontend/src/universe/experience';
import { planetSnapshot } from './fixtures/planetIntegration';
import { label } from '../frontend/src/app/format';
import rawCatalog from './fixtures/fleet-api-catalog.json';
import type { Catalog,State } from '../frontend/src/types/game';
const state=()=>({...planetSnapshot(),empire_levels:{}} as State);
const catalog=rawCatalog as Catalog;
afterEach(()=>{localStorage.clear();});
it('reports actual completions and does not mix planet development',()=>{
 const s=state();s.empire_levels={energy_engineering:0};const visit=visitSnapshot(s);
 s.empire_levels.energy_engineering=1;s.districts.ore_extractor=(s.districts.ore_extractor??0)+1;
 let changes=changesSince(visit,s,catalog);expect(changes.some(x=>x.includes('Pesquisa concluída'))).toBe(true);expect(changes.some(x=>x.includes('Instalação concluída'))).toBe(true);
 s.active_planet={id:'different-world',home:false,planet_index:0};changes=changesSince(visit,s,catalog);
 expect(changes.some(x=>x.includes('Instalação concluída'))).toBe(false);
});
it('shows precise shortages using local stock',()=>{expect(shortage({components:4},{components:10,raw_ore:2})).toEqual([{id:'components',missing:6},{id:'raw_ore',missing:2}]);});

it('reports real completed ship assembly and new private notices',()=>{const s=state();const now=Date.now()/1000;s.observed_at=now;s.ships=[{id:'ship-a',hull_id:'scout_hull',ready_at:now+5,crew:3,mass:10,propulsion_id:'chemical_drive',fuel_id:'ion_fuel'}];const before=visitSnapshot(s);s.observed_at=now+10;s.notices=['Uma carga foi entregue.'];const found=changesSince(before,s,catalog);expect(found.some(x=>x.startsWith('Nave pronta:'))).toBe(true);expect(found).toContain('Uma carga foi entregue.');});
it('announces actual unlocks without inventing a completed technology',()=>{const s=state();const before=visitSnapshot(s);s.unlocked_content.push('nuclear_drive');expect(changesSince(before,s,catalog).some(x=>x.startsWith('Novo desbloqueio:'))).toBe(true);expect(changesSince(before,s,catalog).some(x=>x.startsWith('Pesquisa concluída:'))).toBe(false);});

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
