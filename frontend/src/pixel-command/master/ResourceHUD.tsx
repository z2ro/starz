import type {ReactNode} from 'react';
import type {Catalog,State} from '../../types/game';
import {fmt,storeFull} from '../../app/format';
import {freeEnergy} from '../../universe/experience';
import {PixelIcon,resourcePixelIcons} from '../PixelIcon';
/** From a hundred thousand on, a narrow screen drops the decimals, and from a million on it counts in millions; who listens to the page hears all of it. */
const Amount=({value}:{value:number})=>value<1e5?<>{fmt(value,1)}</>:<><span className="amount-full">{fmt(value,1)}</span><span className="amount-short" aria-hidden="true">{value<1e6?fmt(Math.floor(value)):`${fmt(Math.floor(value/1e4)/100,2)} mi`}</span></>;
export function ResourceIndicator({id,name,value,limit}:{id:string;name:string;value:number;limit?:number}) {
 const shortName=id==='fusion_fuel'?'Fusão':id==='ion_fuel'?'Iônico':undefined;
 const full=storeFull(value,limit);
 return <div className={`resource-indicator resource-${id}`} data-full={full||undefined} title={limit!==undefined?`${name}: ${fmt(value,1)} de ${fmt(limit)}${full?' · armazém cheio, produção parada':''}`:undefined}><PixelIcon name={resourcePixelIcons[id]??(id==='energy'?'energy':'parts')}/><div><span className="resource-name"><span className="resource-full">{name}</span>{shortName&&<span className="resource-short" aria-hidden="true">{shortName}</span>}</span><strong><Amount value={value}/></strong>{limit!==undefined&&<span className="resource-fill" aria-hidden="true"><i style={{width:`${Math.min(100,value/limit*100)}%`}}/></span>}</div></div>;
}
/** What is generated less what is used. A shortage under half a unit shows as 0, not as "-0". */
export const freeEnergyText=(state:State)=>fmt(freeEnergy(state)).replace(/^-0$/,'0');
/** The same number and the same word as in Visão geral. The word of a shortage takes the place of the name, which who listens to the page still hears. */
function EnergyIndicator({state}:{state:State}) {
 const c=state.capacities,short=c.energy_coverage<1,free=freeEnergyText(state);
 return <div className="resource-indicator resource-energy" data-short={short||undefined} title={`Energia livre: ${free}${short?' (déficit)':''} · geração ${fmt(c.energy_generation)}, demanda ${fmt(c.energy_consumption)}`}><PixelIcon name="energy"/><div><span className="resource-name">{short?<><span className="energy-heard">Energia livre: </span>Déficit</>:'Energia livre'}</span><strong>{free}</strong></div></div>;
}
export function ResourceHUD({state,catalog,onPlanet,actions,onDetails,expanded}:{state:State;catalog:Catalog;onPlanet?:(id:string)=>void;actions:ReactNode;onDetails:()=>void;expanded:boolean}) {
 const order=['components','raw_ore','refined_alloy','volatiles','fusion_fuel','ion_fuel'];
 const selected=state.planets?.find(p=>p.id===state.active_planet?.id);
 const resources=[...catalog.resources,...catalog.fuels].filter(r=>r.id in state.stocks).sort((a,b)=>(order.indexOf(a.id)<0?order.length:order.indexOf(a.id))-(order.indexOf(b.id)<0?order.length:order.indexOf(b.id)));
 return <header className="resource-hud"><div className="resource-hud-controls"><LinkBrand/><label className="strategy-planet-picker"><span>Planeta atual</span><strong>{selected?.name??state.system.planet.name} {state.system.x}:{state.system.y}</strong><select aria-label="Planeta atual" value={state.active_planet?.id??''} disabled={!onPlanet} onChange={e=>onPlanet?.(e.target.value)}>{state.planets?.map(p=><option key={p.id} value={p.id}>{p.name} · {p.x}:{p.y}</option>)}</select></label>{actions}</div><section className="px-resources" aria-label={`Estoque local de ${state.system.planet.name}`} data-expanded={expanded}>{resources.map(r=><ResourceIndicator key={r.id} id={r.id} name={r.name} value={state.stocks[r.id]} limit={state.storage?.[r.id]}/>)}<EnergyIndicator state={state}/></section><button className="hud-details" aria-label="Produção e detalhes dos recursos" aria-expanded={expanded} onClick={onDetails}>Produção e detalhes dos recursos</button></header>;
}
function LinkBrand(){return <span className="master-mobile-brand" aria-label="STARZ">STAR<span>Z</span></span>;}
