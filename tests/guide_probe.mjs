// What the screens advise in a state: tests/guide_probe.py asks it, one state a line.
import {createInterface} from 'node:readline';
import * as screens from '../frontend/src/universe/experience';
let catalog;
for await(const line of createInterface({input:process.stdin})){
 const state=JSON.parse(line);if(!catalog){catalog=state;console.log('{}');continue;}
 const now=state.observed_at,{done}=screens.guideProgress(state,{},true),record=state.first_session,bare=!Object.values(state.districts).some(n=>n>0),next=screens.nextOfBase(catalog,state,now);
 console.log(JSON.stringify([
  ...screens.GUIDE_STEPS.filter(step=>!done.has(step.id)).map(step=>({where:step.id,missing:step.builds?.find(id=>!record.includes(id)),...screens.guideAdvice(catalog,state,step,now)})),
  {where:'Visão geral',...screens.recommendation(catalog,state,now,state.research_quotes)},
  // OverviewView.tsx asks this on a planet where something stands.
  ...!bare&&!state.districts.research_lab?[{where:'Colônias',missing:'research_lab',...screens.advisor(catalog,state,now).build('research_lab')}]:[],
  ...next?[{where:'end of the guide',...next}]:[],
 ]));
}
