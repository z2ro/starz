import {readFileSync} from 'node:fs';
import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {PixelShell} from '../frontend/src/pixel-command/PixelShell';
import {PlanetaryStatus} from '../frontend/src/pixel-command/master/PlanetaryStatus';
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
it('shows a skipped step that is only buildings as skipped until they stand',()=>{
 const steps=()=>{fireEvent.click(screen.getByRole('button',{name:/^Guia/}));return within(screen.getByText('Etapas do guia',{selector:'h3'}).parentElement!);};
 const skip=()=>localStorage.setItem('starz.guide.v2.nova',JSON.stringify({seen:true,skipped:['energy']}));
 skip();const view=show({first_session:ALL.filter(part=>part!=='solar_field')});expect(steps().getByText(/^Ligue a energia/).textContent).toBe('Ligue a energia (pulada)');
 view.unmount();skip();show({first_session:ALL});expect(steps().getByText(/Ligue a energia/).textContent).toBe('✓ Ligue a energia');
});
it('shows the free energy in the bar, and a shortage in words',()=>{
 let view=show(energy(1821,2000));const cell=()=>document.querySelector('.resource-energy')!,parts=()=>[cell().querySelector('.resource-name')!.textContent,cell().querySelector('strong')!.textContent];
 expect(cell()).toHaveAttribute('data-short');expect(parts()).toEqual(['Energia livre: Déficit','-179']);
 // Who looks reads the word alone, over the number; who listens hears the name too.
 expect(cell().querySelector('.energy-heard')!.textContent).toBe('Energia livre: ');
 view.unmount();view=show(energy(1000,26000));expect(parts()).toEqual(['Energia livre: Déficit','-25.000']);
 view.unmount();show(energy(30,12));
 expect(cell()).not.toHaveAttribute('data-short');expect(parts()).toEqual(['Energia livre','18']);
});
it('shows a shortage under half a unit without a sign, in the bar and in Visão geral',()=>{
 const state={...planetSnapshot(),observed_at:NOW,...energy(10,10.3)};
 const view=show(energy(10,10.3));expect(document.querySelector('.resource-energy strong')!.textContent).toBe('0');expect(document.querySelector('.resource-energy')).toHaveAttribute('data-short');
 view.unmount();render(<MemoryRouter><PlanetaryStatus state={state}/></MemoryRouter>);
 const row=screen.getByText('Energia livre').closest('.planetary-status-row')!;expect(row.querySelector('strong')!.textContent).toBe('0');expect(row.querySelector('small')!.textContent).toBe('Déficit');
});
it('leaves the energy the width of its number, and the link beside it at most 45% of their row',()=>{
 const css=(name:string)=>readFileSync(`frontend/src/pixel-command/master/${name}.css`,'utf8');
 expect(css('master-ui')).toMatch(/\.px-resources\{grid-template-columns:repeat\(4,minmax\(0,1fr\)\)[^}]* minmax\(max-content,\.95fr\)\}/);
 expect(css('phone').match(/repeat\(6,minmax\(0,1fr\)\) minmax\(max-content,1fr\)/g)).toHaveLength(2);
 expect(css('phone')).toMatch(/\.hud-details\{max-width:45%;[^}]*white-space:normal\}/);
});
it('keeps the end of the guide between the planet and the details of the stocks on the narrowest phones',()=>{
 const css=readFileSync('frontend/src/universe/guide.css','utf8');
 // With 130px at 335 to 350px the notice lay over the place of a tap on the details.
 expect(css).toMatch(/@media\(max-width:350px\)\{[^}]*\.guide-end\{top:118px\}\}\s*@media\(max-width:324px\)\{[^}]*\.guide-end\{top:130px\}\}/);
});
