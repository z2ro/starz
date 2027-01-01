import {afterEach,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter,Outlet,Routes,Route} from 'react-router-dom';
import {planetIdentity,systemPlanetSummary,knownPlanetValue} from '../frontend/src/galaxy/planetIdentity';
import {identityFixtures as fixtures,identityRoster as roster} from './fixtures/galaxyIdentity';
import {stargraveMover,visualPosition} from '../frontend/src/galaxy/galaxyPresentation';
import {planetSnapshot,planetCatalog} from './fixtures/planetIntegration';
import {GalaxyView} from '../frontend/src/views/GalaxyView';
import type {GalaxySystem} from '../frontend/src/types/game';
const query=vi.hoisted(()=>({data:undefined as unknown,isPending:false,isError:false}));
vi.mock('../frontend/src/api/queries',()=>({useGalaxyQuery:()=>query}));
const universe=vi.hoisted(()=>({players:[] as object[]}));
vi.mock('../frontend/src/universe/useUniverse',()=>({useUniverse:()=>({data:universe})}));
vi.mock('../frontend/src/galaxy/OrbitalSystemScene',()=>({OrbitalSystemScene:()=>null}));
afterEach(()=>{cleanup();universe.players=[];});
it('uses the exact coordinates/index roster entry for home, never system.home or planet zero',()=>{
 expect(planetIdentity(fixtures.two,fixtures.two.planets![0],roster).kind).toBe('unclaimed');
 expect(planetIdentity(fixtures.two,fixtures.two.planets![1],roster)).toMatchObject({kind:'home',index:1,ordinal:2,ownedId:roster[0].id});
 expect(planetIdentity(fixtures.multiple,fixtures.multiple.planets![2],roster).kind).toBe('owned');
 expect(planetIdentity({...fixtures.two,x:9},fixtures.two.planets![1],roster)).toMatchObject({kind:'owned',ownedId:undefined});
});
it.each(Object.entries(fixtures))('provides an authoritative status for %s',(_,system)=>{
 for(const planet of system.planets!){const result=planetIdentity(system,planet,roster);expect(result.label).toBeTruthy();expect(result.ordinal).toBe(planet.planet_index+1);}
});
it('does not confuse occupancy, eligibility and missing information',()=>{
 expect(planetIdentity(fixtures.occupied,fixtures.occupied.planets![0],roster)).toMatchObject({kind:'occupied',canColonize:false});
 expect(planetIdentity(fixtures.unknown,fixtures.unknown.planets![0],roster)).toMatchObject({kind:'unknown',canColonize:false});
 const own=fixtures.two.planets![1];expect(planetIdentity(fixtures.two,{...own,ownership:'UNCLAIMED'},roster).kind).toBe('unknown');
});
it('counts only known planets, preserving partial ownership uncertainty and fog of war',()=>{
 expect(systemPlanetSummary(fixtures.multiple,roster)).toEqual({known:3,owned:2,confirmedOwned:2});
 expect(systemPlanetSummary(fixtures.unknown,roster)).toEqual({known:1,owned:null,confirmedOwned:0});
 expect(systemPlanetSummary({...fixtures.two,knowledge_level:'UNKNOWN'},roster)).toEqual({known:null,owned:null,confirmedOwned:null});
});
function mount(system:GalaxySystem,more:object={}){
 query.data={systems:[system],home:[-2,-1],center:[-2,-1],radius:2};const state=planetSnapshot();state.planets=roster;Object.assign(state,more);
 const execute=vi.fn(),setActivePlanetId=vi.fn();
 render(<MemoryRouter><Routes><Route element={<Outlet context={{state,catalog:planetCatalog,execute,setActivePlanetId}}/>}><Route path="/" element={<GalaxyView/>}/><Route path="/planet" element={<p>Existing planet inspector</p>}/></Route></Routes></MemoryRouter>);return{execute,setActivePlanetId};
}
it('shows system identity separately and manages the correct homeworld',()=>{
 const {setActivePlanetId}=mount(fixtures.two),inspector=screen.getByRole('complementary',{name:'Inspetor do sistema'});
 expect(within(inspector).getByText(/Estrela classe K.*2 planetas conhecidos.*1 próprio/)).toBeTruthy();
 fireEvent.click(screen.getByRole('button',{name:/P2 · Nativa/}));
 expect(within(inspector).getByText('Planeta natal',{exact:true})).toBeTruthy();
 expect(within(inspector).getByText('P2 · Nativa')).toBeTruthy();expect(within(inspector).getByText('17 °C')).toBeTruthy();
 expect(screen.getByRole('link',{name:'Planejar missão para -2:-1'})).toHaveAttribute('href',`#/fleets?plan=1&x=-2&y=-1&mission=REINFORCE&target=${roster[0].id}`);
 fireEvent.click(screen.getByRole('link',{name:'Abrir planeta e instalações'}));expect(setActivePlanetId).toHaveBeenCalledWith(roster[0].id);expect(screen.getByText('Existing planet inspector')).toBeTruthy();
});
it('exposes only read-only colonization requirements and preserves the real destination',()=>{
 const {execute}=mount(fixtures.one);fireEvent.click(screen.getByRole('button',{name:/P1 · Pelagos/}));
 expect(screen.getByRole('link',{name:'Planejar missão para -2:-1'})).toHaveAttribute('href','#/fleets?plan=1&x=-2&y=-1&mission=COLONIZE&planet_index=0');
 fireEvent.click(screen.getByRole('button',{name:'Ver requisitos de colonização'}));
 expect(within(screen.getByRole('dialog',{name:'Colonização · Pelagos'})).getByText(/^Elegibilidade confirmada nesta consulta\./)).toBeVisible();expect(execute).not.toHaveBeenCalled();
});
const short=(reason:string,more={})=>({...fixtures.one,planets:[{...fixtures.one.planets![0],viability:'VIABLE',...more,colonization:{eligible:false,reason,population:20,cost:{}}}]}) as GalaxySystem,mission=()=>screen.getByRole('link',{name:'Planejar missão para -2:-1'}).getAttribute('href');
it('opens the colony also while something is missing for it, and gives the way to more people',()=>{
 mount(short('População disponível insuficiente.'));fireEvent.click(screen.getByRole('button',{name:/P1 · Pelagos/}));expect(mission()).toBe('#/fleets?plan=1&x=-2&y=-1&mission=COLONIZE&planet_index=0');
 expect(screen.getByRole('link',{name:'Aumentar população →'})).toHaveAttribute('href','/development?section=population');expect(screen.queryByText(/Não recebe colônia/)).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Ver requisitos de colonização'}));expect(within(screen.getByRole('dialog',{name:'Colonização · Pelagos'})).getByRole('link',{name:'Aumentar população →'})).toBeInTheDocument();
});
it('says on the map why a planet takes no colony at all',()=>{
 mount(short('Ambiente não suporta colonização atual.',{viability:'HOSTILE'}));fireEvent.click(screen.getByRole('button',{name:/P1 · Pelagos/}));expect(mission()).toContain('mission=MOVE');expect(screen.getByText('Destino -2:-1 · planeta 1, sem colônia.')).toBeVisible();expect(screen.getByText(/· Não recebe colônia: Ambiente não suporta colonização atual\.$/)).toBeVisible();expect(screen.queryByRole('link',{name:'Aumentar população →'})).toBeNull();
 fireEvent.click(screen.getByRole('button',{name:'Ver requisitos de colonização'}));expect(within(screen.getByRole('dialog',{name:'Colonização · Pelagos'})).getByText('Ambiente não suporta colonização atual.')).toBeVisible();
});
it.each([['that has an owner',{viability:'HOSTILE',ownership:'OCCUPIED'},{},'MOVE'],['that the server lets the player colonize',{viability:'HOSTILE'},{eligible:true},'COLONIZE'],['for which the server gives no reason',{viability:'HOSTILE'},{reason:null},'MOVE'],['that could hold a colony and has an owner',{viability:'VIABLE',ownership:'OCCUPIED'},{},'MOVE']])('does not say that a planet takes no colony: one %s',(_,more,colonization,kind)=>{
 const system=short('Motivo.',more);Object.assign(system.planets![0].colonization!,colonization);mount(system);fireEvent.click(screen.getByRole('button',{name:/P1 · Pelagos/}));
 expect(mission()).toContain('mission='+kind);expect(screen.getByText('Destino -2:-1 · planeta 1.')).toBeVisible();expect(screen.queryByText(/Não recebe colônia/)).toBeNull();
});
it.each(['occupied','unknown'] as const)('never offers colonization for %s',kind=>{
 mount(fixtures[kind]);fireEvent.click(screen.getByRole('button',{name:kind==='occupied'?/P1 · Fortaleza/:/P1 · Enigmático/}));
 expect(screen.queryByRole('button',{name:'Ver requisitos de colonização'})).toBeNull();
 expect(screen.getByRole('link',{name:'Planejar missão para -2:-1'})).toHaveAttribute('href','#/fleets?plan=1&x=-2&y=-1&mission=MOVE&planet_index=0');
});

it('offers to look at the planet of another empire, by the name that the server has for it',()=>{
 universe.players=[{id:'rival',name:'Rival',self:false,planets:[{id:'deles',x:-2,y:-1,index:0}]}];mount(fixtures.occupied);fireEvent.click(screen.getByRole('button',{name:/P1 · Fortaleza/}));expect(mission()).toBe('#/fleets?plan=1&x=-2&y=-1&mission=RECON&target=deles');
});
it('says nothing about a colony on a planet with an owner',()=>{mount(fixtures.occupied);fireEvent.click(screen.getByRole('button',{name:/P1 · Fortaleza/}));expect(screen.getByText('Gravidade')).toBeVisible();expect(screen.queryByText(/Elegibilidade/)).toBeNull();});
it('asks for a planet on the tab of the planet while none is selected',()=>{mount(fixtures.two);expect(screen.queryByText('Selecione um planeta no sistema ou na lista.')).toBeNull();fireEvent.click(screen.getByRole('tab',{name:'Planeta'}));expect(screen.getByText('Selecione um planeta no sistema ou na lista.')).toBeVisible();});
it.each([['has an owner now',[{...fixtures.one.planets![0],ownership:'OCCUPIED'}]],['is not on the map any more',[]]])('closes the requirements of a colony when the planet %s',(_,planets)=>{
 mount(fixtures.one);fireEvent.click(screen.getByRole('button',{name:/P1 · Pelagos/}));fireEvent.click(screen.getByRole('button',{name:'Ver requisitos de colonização'}));expect(screen.getByRole('dialog',{name:'Colonização · Pelagos'})).toBeTruthy();
 query.data={...query.data as object,systems:[{...fixtures.one,planets}]};fireEvent.click(screen.getByRole('tab',{name:'Sistema'}));expect(screen.queryByRole('dialog')).toBeNull();
});
it('never formats missing physical properties as measured zero',()=>{expect(knownPlanetValue(undefined,'K')).toBe('Não informado');expect(knownPlanetValue(null,'%')).toBe('Não informado');expect(knownPlanetValue(NaN,'g')).toBe('Não informado');expect(knownPlanetValue(0,'%')).toBe('0 %');});

it('labels a known absent star without an ordinary-star marker or live luminosity',()=>{
 const absent:GalaxySystem={...fixtures.two,star:{...fixtures.two.star!,present:false,canonical_star_id:'captured-source',lifecycle:'absent'}};
 const {execute}=mount(absent),inspector=screen.getByRole('complementary',{name:'Inspetor do sistema'});
 expect(within(inspector).getByText(/Astro confinado\/ausente · classe de origem K/)).toBeTruthy();
 expect(within(inspector).getByText('Estrela ausente · sistema preservado.')).toBeTruthy();
 expect(within(inspector).queryByText('Luminosidade')).toBeNull();
 expect(within(inspector).queryByText(/Estrela classe K/)).toBeNull();
 const marker=screen.getByRole('button',{name:/coordenadas -2:-1, mapeado, astro confinado\/ausente/});
 expect(marker.querySelector('.absent-stellar-symbol')).not.toBeNull();
 expect(marker.querySelector('.stellar-symbol')).toBeNull();
 expect(marker).toHaveAttribute('data-system-key','-2:-1');
 expect(within(marker).getByText('Astro ausente · 2 planetas')).toBeTruthy();
 expect(execute).not.toHaveBeenCalled();
});

it('does not reveal absence or historical stellar data from a malformed UNKNOWN system',()=>{
 const unknown:GalaxySystem={...fixtures.two,knowledge_level:'UNKNOWN',name:'SECRET_SOURCE',star:{...fixtures.two.star!,present:false,canonical_star_id:'SECRET_STAR',lifecycle:'absent'}};
 mount(unknown);
 const marker=screen.getByRole('button',{name:/Localização não identificada, coordenadas -2:-1, não identificado/});
 expect(marker.querySelector('.unidentified-symbol')).not.toBeNull();
 expect(marker.querySelector('.absent-stellar-symbol')).toBeNull();
 expect(marker.querySelector('.stellar-symbol')).toBeNull();
 expect(screen.queryByText(/Astro confinado|Astro ausente|Estrela ausente|classe de origem|Luminosidade/)).toBeNull();
 expect(screen.queryByText(/SECRET_SOURCE|SECRET_STAR/)).toBeNull();
 expect(screen.queryByRole('button',{name:'Abrir sistema',exact:true})).toBeNull();
});
const LIMIT='Astrofísica insuficiente: limite de colônias.';
it.each([['a hostile planet','HOSTILE','Ambiente não suporta colonização atual. '+LIMIT],['a planet that could hold a colony','VIABLE',LIMIT]])('says at the limit of colonies what stands against %s',(_,viability,text)=>{
 mount(short(LIMIT,{viability}));fireEvent.click(screen.getByRole('button',{name:/P1 · Pelagos/}));const line=screen.getByRole('complementary',{name:'Inspetor do sistema'});expect(line).toHaveTextContent(viability==='HOSTILE'?'· Não recebe colônia: '+text:text);if(viability==='VIABLE')expect(line).not.toHaveTextContent(/Não recebe colônia|Ambiente não suporta/);
 fireEvent.click(screen.getByRole('button',{name:'Ver requisitos de colonização'}));expect(screen.getByRole('dialog',{name:'Colonização · Pelagos'})).toHaveTextContent(text);
});
const at=(x:number,y:number)=>{const p=visualPosition({x,y});return `translate(${p.x} ${p.y})`;};
const legend=()=>document.querySelector('.spatial-legend')!;
it('explains the sign of a removed star only when one is on the map, and with that sign',()=>{
 mount(fixtures.two);expect(legend()).not.toHaveTextContent('Estrela removida');cleanup();
 mount({...fixtures.two,star:{...fixtures.two.star!,present:false}});const entry=screen.getByText('Estrela removida'),sign=document.querySelector('[data-system-key] .absent-stellar-symbol')!;expect(legend()).toContainElement(entry);
 expect(entry.querySelector('.absent-stellar-symbol')!.outerHTML).toBe(sign.outerHTML);
});
it('shows no Stargrave to a player without one',()=>{mount(fixtures.two);expect(document.querySelector('.stargrave-symbol')).toBeNull();expect(legend()).not.toHaveTextContent('Stargrave');});
it('shows the own Stargrave where it stands, without a route',()=>{
 mount(fixtures.two,{stargraves:[{id:'s',state:'operational',x:-2,y:-1}]});const link=screen.getByRole('link',{name:'Sua Stargrave, em -2:-1'});expect(link).toHaveAttribute('href','#/stellar');expect(link.parentElement).toHaveAttribute('transform',at(-2,-1));
 expect(document.querySelectorAll('.galaxy-route')).toHaveLength(0);expect(legend()).toHaveTextContent('Sua Stargrave');
});
it('shows the own Stargrave on its way, between the system that it left and its destination',()=>{
 mount(fixtures.two,{observed_at:150,stargraves:[{id:'s',state:'transit',x:-2,y:-1,destination_x:0,destination_y:-1,departure_at:100,arrival_at:200}]});
 const link=screen.getByRole('link',{name:'Sua Stargrave, em viagem para 0:-1'});expect(link.parentElement).toHaveAttribute('transform',(()=>{const a=visualPosition({x:-2,y:-1}),b=visualPosition({x:0,y:-1});return `translate(${(a.x+b.x)/2} ${(a.y+b.y)/2})`;})());expect(document.querySelectorAll('.galaxy-route')).toHaveLength(1);
});
it('sets the sign of a Stargrave that stands beside its star, and of one on its way on its route',()=>{
 const sign=()=>document.querySelector('.galaxy-stargrave-marker>g')!.getAttribute('transform');
 mount(fixtures.two,{stargraves:[{id:'s',state:'operational',x:-2,y:-1}]});expect(sign()).toMatch(/^translate\(-76 0\)/);cleanup();
 mount(fixtures.two,{observed_at:150,stargraves:[{id:'s',state:'transit',x:-2,y:-1,destination_x:0,destination_y:-1,departure_at:100,arrival_at:200}]});expect(sign()).toMatch(/^translate\(0 0\)/);
});
const fleet=(operation:string)=>({id:'f',name:'Frota de ataque (2 naves)',ship_ids:['a','b'],status:'ARRIVED',mission:'MOVE',operation,x:-2,y:-1,destination_x:-2,destination_y:-1,eta:0,propulsion:'chemical_drive',mode:'NORMAL',fuel_cost:0,fuel_reserve:0,departure_at:0,arrival_at:0});
it.each([['ATTACK','Atacar'],['CORE_PICKUP','Coleta do núcleo'],['NEW_THING','Missão']])('says what a fleet on the map does for %s, without an id',(operation,text)=>{
 mount(fixtures.two,{ships:[],fleets:[fleet(operation)]});fireEvent.click(screen.getByRole('tab',{name:'Frotas (1)'}));const panel=screen.getByRole('complementary',{name:'Inspetor do sistema'});
 expect(within(panel).getByRole('heading',{name:'Frota de ataque (2 naves)'})).toBeInTheDocument();expect(panel).toHaveTextContent(`Chegada em -2:-1 · ${text}`);expect(panel).not.toHaveTextContent(operation);
});
it('takes a Stargrave that stands for a fleet that has arrived',()=>{expect(stargraveMover({id:'s',state:'damaged',x:3,y:4})).toEqual({id:'s',status:'ARRIVED',x:3,y:4,destination_x:3,destination_y:4,departure_at:0,arrival_at:0});});
