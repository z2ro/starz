import {Link} from 'react-router-dom';
import {Refusal} from '../universe/ExperienceUI';
/** Why a planet takes no colony. At the limit of colonies it leads to the research that raises it. */
export function ColonyRefusal({reason}:{reason:string}){return <><Refusal reason={reason}/>{reason.includes('Astrofísica insuficiente')&&<> <Link to="/research?tech=astrophysics">Pesquisar Astrofísica colonial →</Link></>}</>;}
