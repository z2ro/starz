import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { PixelShell } from '../frontend/src/pixel-command/PixelShell';
import { PixelCommand } from '../frontend/src/pixel-command/PixelCommand';
import { planetSnapshot } from './fixtures/planetIntegration';
import rawCatalog from './fixtures/fleet-api-catalog.json';
import type { State } from '../frontend/src/types/game';
vi.mock('../frontend/src/components/planet/PlanetProceduralView',()=>({PlanetProceduralView:({onFailure}:{onFailure:(s:string)=>void})=><button onClick={()=>onFailure('WebGL unavailable')}>Simular perda de WebGL</button>}));
vi.mock('../frontend/src/universe/stellar',async original=>({...await original<typeof import('../frontend/src/universe/stellar')>(),useStellar:()=>({})}));
vi.mock('../frontend/src/universe/useUniverse',()=>({useUniverse:()=>({data:{empire_id:'pixel-qa',name:'Civilização QA',colony_limit:2}})}));
afterEach(()=>{cleanup();localStorage.clear();});
function mount(s:State=planetSnapshot()){
 return render(<MemoryRouter initialEntries={['/universe']}><Routes><Route element={<Outlet context={{state:s,catalog:rawCatalog,snapshotReady:true,setActivePlanetId:vi.fn()}}/>}><Route path="/universe" element={<PixelShell state={s} catalog={rawCatalog}><PixelCommand/></PixelShell>}/></Route></Routes></MemoryRouter>);
}
it('shows local resources once, with nominal rates and real planet identity',()=>{
 const s=planetSnapshot();s.stocks.raw_ore=1234;mount(s);
 expect(screen.getByRole('region',{name:`Estoque local de ${s.system.planet.name}`}).textContent).toContain('1.234');
 expect(screen.getByRole('region',{name:'Planeta atual'}).textContent).toContain(s.system.planet.name);
 fireEvent.click(screen.getByRole('button',{name:'Produção e detalhes dos recursos'}));
 expect(screen.getAllByText(/\/min nominal/).length).toBeGreaterThan(0);
});
it('falls back explicitly to image when WebGL fails',()=>{
 mount();fireEvent.click(screen.getByRole('button',{name:'Simular perda de WebGL'}));
 expect(screen.getByRole('button',{name:'Gerado'})).toBeDisabled();
 expect(screen.getByRole('button',{name:'Imagem'})).toHaveAttribute('aria-pressed','true');
 expect(screen.getByText(/Planeta gerado indisponível/)).toBeTruthy();
});
it('uses real construction progress and routes orders to existing gameplay',()=>{
 const s=planetSnapshot();s.observed_at=200;s.construction=[{id:'ore_extractor',started_at:100,complete_at:300}];mount(s);
 fireEvent.click(screen.getByRole('button',{name:/Operações ·/}));
 const activities=screen.getByRole('region',{name:'Atividades em andamento'});
 expect(within(activities).getAllByRole('progressbar')[0]).toHaveAttribute('aria-valuenow','50');
 expect(screen.getByRole('navigation',{name:'Ordens rápidas'}).querySelector('a')?.getAttribute('href')).toBe('/development');
});
it('recommends capacity repair from the real shortage and exposes actual notices',()=>{
 const s=planetSnapshot();s.capacities.energy_coverage=.5;s.notices=['Carga entregue.'];mount(s);
 expect(screen.getByText(/Restabeleça a produção/)).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:/Registros/}));
 expect(within(screen.getByRole('region',{name:'Registros recentes'})).getByText('Carga entregue.')).toBeTruthy();
});

describe('the recommendation about the ships',()=>{
 const busy=(change:object)=>{const s=planetSnapshot();s.observed_at=200;s.research={...s.research,active:'weapons'};s.fleets=[];s.ships=[{...s.ships[0],id:'a',hull_id:'scout_hull',ready_at:100}];Object.assign(s,change);return s;};
 const fleet=(status:string)=>[{...planetSnapshot().fleets[0],ship_ids:['a'],status}] as State['fleets'];
 it.each([
  ['a Horizon is ready',{},'Novos destinos à vista'],['it stands in a fleet',{fleets:fleet('ARRIVED')},'Novos destinos à vista'],
  ['it is being built',{ships:[{...planetSnapshot().ships[0],id:'a',hull_id:'scout_hull',ready_at:300}]},'Nenhuma exploradora livre agora'],['it is away',{fleets:fleet('TRANSIT')},'Nenhuma exploradora livre agora'],
  ['there is only a freighter',{ships:[{...planetSnapshot().ships[0],hull_id:'wayfarer_hull',ready_at:100}]},'Prepare a primeira exploradora'],['there is no ship',{ships:[]},'Prepare a primeira exploradora'],
  ['nothing is built',{districts:{}},'Comece pelo Campo solar'],['the first work is under way',{districts:{},construction:[{id:'solar_field',started_at:0,complete_at:900}]},'Primeira obra em andamento'],
  ['there is no laboratory',{districts:{solar_field:1},planets:[]},'Falta o Centro de Pesquisa'],['there is no yard',{districts:{solar_field:1,research_lab:1},planets:[],ships:[]},'Falta o Estaleiro'],
  ['the yard may stand on another planet',{districts:{solar_field:1,research_lab:1},planets:[{},{}],ships:[]},'Prepare a primeira exploradora'],['the laboratory may stand on another planet',{districts:{solar_field:1},planets:[{},{}]},'Novos destinos à vista'],
  ['the yard is gone and the Horizon is there',{districts:{solar_field:1,research_lab:1},planets:[{}]},'Novos destinos à vista'],['the yard stands',{districts:{solar_field:1,research_lab:1,orbital_shipyard:1},planets:[{}],ships:[]},'Prepare a primeira exploradora'],
  ['the answer names no planets',{districts:{solar_field:1},planets:undefined},'Falta o Centro de Pesquisa'],
 ])('when %s',(_,change,title)=>{mount(busy(change));expect(document.querySelector('.strategy-transmission')).toHaveTextContent(`Transmissão · ${title}`);});
});
