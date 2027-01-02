import {readFileSync} from 'node:fs';
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {PixelShell} from '../frontend/src/pixel-command/PixelShell';
import type {Catalog,State} from '../frontend/src/types/game';
import {planetSnapshot} from './fixtures/planetIntegration';
import rawCatalog from './fixtures/fleet-api-catalog.json';
const NOW=1_800_000_000,catalog=rawCatalog as unknown as Catalog,ALL=['solar_field','orbital_shipyard','civil_district','ore_extractor','research_lab','processor','ship','research','mission','return'];
vi.mock('../frontend/src/universe/useUniverse',()=>({useUniverse:()=>({data:{name:'Nova',empire_id:'nova',colony_limit:2,players:[{id:'nova',self:true,name:'Nova',planets:[],protected_until:1_800_604_800}]}})}));
afterEach(()=>{cleanup();localStorage.clear();});
const show=(change:Partial<State>)=>render(<MemoryRouter initialEntries={['/economy']}><PixelShell state={{...planetSnapshot(),observed_at:NOW,...change}} catalog={catalog}>Tela</PixelShell></MemoryRouter>);
const energy=(generation:number,consumption:number)=>({capacities:{...planetSnapshot().capacities,energy_generation:generation,energy_consumption:consumption,energy_coverage:consumption?Math.min(1,generation/consumption):1}});

it('says the end of the guide in the line of the operations, not over the frame',()=>{
 show({first_session:ALL});const notice=screen.getByText('Guia concluído. Veja o que vem depois.').closest('[role=status]')!;
 expect(notice.parentElement).toHaveClass('viewport-operations');
 const css=readFileSync('frontend/src/universe/guide.css','utf8');
 expect(css).toMatch(/\.viewport-operations>\.toast\.guide-end\{position:static/);
 // It waits while the answer to an order stands there.
 expect(css).toMatch(/:has\(>\.toast\) \.toast\.guide-end\{display:none\}/);
});
it('shows a skipped step as skipped until it is done',()=>{
 localStorage.setItem('starz.guide.v2.nova',JSON.stringify({seen:true,skipped:['ship','research']}));
 show({first_session:ALL.filter(part=>part!=='research')});fireEvent.click(screen.getByRole('button',{name:'Guia concluído'}));
 const steps=within(screen.getByText('Etapas do guia',{selector:'h3'}).parentElement!);
 expect(steps.getByText('✓ Construa a Horizon')).toBeTruthy();expect(steps.getByText('Comece a pesquisar (pulada)')).toBeTruthy();expect(steps.getAllByText(/\(pulada\)/)).toHaveLength(1);
});
it('shows the free energy in the bar, and a shortage in words',()=>{
 let view=show(energy(1821,2000));const cell=()=>document.querySelector('.resource-energy')!;
 expect(cell()).toHaveAttribute('data-short');expect(cell().textContent).toBe('Energia livre-179 déficit');
 view.unmount();view=show(energy(1000,2790));expect(cell()).toHaveAttribute('data-short','long');expect(cell().textContent).toBe('Energia livre-1.790 déficit');
 view.unmount();show(energy(30,12));
 expect(cell()).not.toHaveAttribute('data-short');expect(cell().textContent).toBe('Energia livre18');
});
