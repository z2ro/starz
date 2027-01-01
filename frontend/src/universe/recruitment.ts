import type { Catalog, State } from '../types/game';
/** Inhabitants that one order of the screen welcomes. */
export const RECRUIT_PEOPLE=10;
/** The larger order beside it: the most that `Recruit` in starz/persistent/routes.py takes at once. */
export const RECRUIT_MANY=100;
/** Copy of RECRUIT_COST in starz/economy.py: neither the state nor the catalog carries it. tests/test_recruitment_and_fuel.py compares the two sides. */
const PRICE={volatiles:40,components:4};
export function recruitPrice(catalog:Pick<Catalog,'technologies'>,state:Pick<State,'empire_levels'>,people=RECRUIT_PEOPLE):Record<string,number>{
 const bonus=catalog.technologies.reduce((sum,tech)=>{
  const level=state.empire_levels?.[tech.id]??0;
  return Object.entries(tech.milestones??{}).reduce((n,[at,effects])=>level>=Number(at)?n+(effects.recruitment??0):n,sum+(tech.effects?.recruitment??0)*level);
 },0);
 return {volatiles:people*PRICE.volatiles/(1+bonus),components:people*PRICE.components};
}
