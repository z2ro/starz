import {WorkspaceHeader} from '../../pixel-command/master/MasterUI';
import { HomeworldBadge } from './HomeworldBadge';
import { Icon } from '../ui/Icon';
import type { State } from '../../types/game';

export function PlanetHeader({ state }: { state: State }) {
  const active = state.active_planet;
  return <header className="planet-header">
    <div className="hero-kicker"><Icon name="planetActive" className="ui-icon kicker-icon" /> COMANDO PLANETÁRIO</div>
    <div className="planet-header-title"><WorkspaceHeader as="div" title={state.system.planet.name} icon="planet"/>{active?.home && <HomeworldBadge />}</div>
    <span className="planet-context">{state.system.name} · {state.system.x}:{state.system.y} · Planeta {(active?.planet_index??0)+1}</span>
  </header>;
}
