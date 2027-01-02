export type Content = { id: string; name: string; description: string; category: string; cost: Record<string, number>; requires: string[] };
export type District = Content & { duration: number; workforce: number; /** An order to build it does not ask for free workers; it uses them when it operates. */ builds_without_free_workers?: boolean; /** Its last level on a planet cannot be demolished. */ last_level_stays?: boolean; energy_generation: number; energy_consumption: number; production: Record<string, number>; processing: Record<string, number>; research_rate: number; population_capacity: number; industrial_capacity: number; construction_slots: number; shipyard_slots: number };
export type ResearchDomain = 'civil' | 'military' | 'fundamental';
export type ResearchJob = {active:string|null;remaining_work:number;complete_at:number|null;total_work?:number};
export type Technology = Content & { future_unlocks?:string[]; domain?:ResearchDomain; tier?:number; kind?:'repeatable'|'breakthrough'; advances_tier?:number|null; milestones?:Record<string,Record<string,number>>; duration: number; unlocks: string[]; effects?: Record<string,number>; level_requires?: Record<string,number>; infrastructure?: Record<string,number>; level_cost_growth?: number };
export type Hull = Content & {hull_points?:number;weapon_damage?:number;shield_points?:number;combat_class?:string; classification: string; role: string; mass: number; crew: number; duration: number; compatible_propulsion: string[]; combat_power?: number; cargo_capacity?: number; science_bonus?: number; carrier_capacity?: number };
export type Propulsion = Content & { compatible_fuels: string[]; speed_factor: number; fuel_efficiency: number; thermal_load: number; signature: number };
export type Fuel = Content & { energy_density: number; storage_factor: number };
export type TravelMode = Content & { travel_time_modifier: number; fuel_modifier: number; thermal_modifier: number; signature_modifier: number };
export type Catalog = {defenses?:import('../universe/defenseTypes').DefenseDesign[]; resources: Content[]; districts: District[]; technologies: Technology[]; ships: Hull[]; propulsion: Propulsion[]; fuels: Fuel[]; travel_modes: TravelMode[] };
export type Planet = { name: string; mass: number; radius: number; gravity: number; orbital_distance: number; temperature: number; atmosphere: string; radiation: number; magnetic_field: number; water: number; geological_activity: number; mineral_profile: Record<string, number>; usable_surface: number };
export type Fleet = { operation?: string; id: string; name: string; status: 'ARRIVED' | 'TRANSIT'; mission: 'MOVE' | 'SURVEY' | 'COLONIZE'; target_planet_index?: number | null; x: number; y: number; destination_x: number; destination_y: number; ship_ids: string[]; eta: number; propulsion: string; mode: string; fuel_cost: number; fuel_reserve?: number; departure_at: number; arrival_at: number };
export type Ship = { id: string; hull_id: string; propulsion_id: string; fuel_id: string; crew: number; mass: number; ready_at: number; origin_planet_id?: string | null; system_x?: number | null; system_y?: number | null; /** Own planet where the ship stands or is built; null in open space and on its way. */ planet_id?: string | null };
/** A Stargrave of the player: the system where it stands, and while `state` is `transit` the system that it left, its destination and both times. */
export type Stargrave = { id: string; state: string; x: number; y: number; destination_x?: number; destination_y?: number; departure_at?: number; arrival_at?: number };
export type State = {
  economic_districts: District[]; empire_levels?: Record<string,number>; research_work?: number | null; building_quotes?: Record<string,{cost:Record<string,number>;duration:number;level:number;next_level:number;/** False for the free first levels of the home planet that wait for no free energy and no free worker. */ asks_free_capacity?:boolean}>;
  observed_at?: number;
  system: { name: string; x: number; y: number; star: { stellar_class: string; mass: number; luminosity: number; age: number; activity: number }; companions?: Array<{ stellar_class: string; mass: number; luminosity: number; age: number; activity: number }>; planet: Planet };
  stocks: Record<string, number>;
  capacities: Record<string, number> & { energy_generation: number; energy_consumption: number; energy_coverage: number; industrial_capacity: number; construction_slots: number; construction_slots_available: number; shipyard_slots: number; shipyard_slots_available: number; effective_research_rate: number; workforce_supply: number; workforce_demand: number; workforce_coverage: number; crew_committed: number };
  population: { total: number; available: number; capacity: number };
  districts: Record<string, number>;
  construction: Array<{ id: string; started_at: number; complete_at: number }>;
  science?: Record<ResearchDomain,{capacity:number;specialized:number;rate:number}>;
  ship_health?:Record<string,number>;
  defenses?:import('../universe/defenseTypes').DefenseInventory;
  /** Storage ceiling per resource on the active planet; production stops there, deliveries may exceed it. */
  storage?:Record<string,number>;
  /** Universe speed multiplier; 1 is the designed pace. */
  speed?:number;
  /** Steps of the first session that the server has recorded; null in an empire without this record. */
  first_session?:string[]|null;
  /** True only on a local development server started with STARZ_DEV_UNLOCK=1. */
  dev_unlock?:boolean;
  research_domains: Record<ResearchDomain,ResearchJob>;
  research: { active: string | null; complete_at: number | null; completed: string[]; remaining_work: number };
  active_planet?: { id: string | null; planet_index: number; home: boolean };
  planets?: Array<{ id: string; name: string; x: number; y: number; planet_index: number; population_total: number; home: boolean; stocks?: Record<string, number> }>;
  fleets: Fleet[];
  /** The player's own Stargraves, on the map. Absent without one. */
  stargraves?: Stargrave[];
  ships: Ship[];
  travel_modes: TravelMode[];
  notices: string[];
  /** When each of the notices was written, in their order: the newest first. */
  notice_times?: number[];
  unlocked_content: string[];
};
export type GalaxyPlanet = { planet_index: number; name: string; gravity: number; temperature: number; water: number; radiation: number; viability: 'VIABLE' | 'HOSTILE' | 'UNINHABITABLE'; ownership: 'OWNED' | 'OCCUPIED' | 'UNCLAIMED'; colonization: { eligible: boolean; reason: string | null; population: number; cost: Record<string, number> } };
export type GalaxySystem = { id: string; name?: string; x: number; y: number; distance: number; home: boolean; knowledge_level: 'UNKNOWN' | 'SURVEYED'; star?: { present?:boolean; canonical_star_id?:string; lifecycle?:string; reserved?:boolean; stellar_class: string; luminosity: number; activity: number }; /** The other stars of a system with several, brightest first. */ companions?: Array<{ stellar_class: string; luminosity: number; activity: number }>; planet?: { name: string; gravity: number; temperature: number; water: number; radiation: number }; planets?: GalaxyPlanet[] };
export type Galaxy = { center: number[]; home: number[]; radius: number; systems: GalaxySystem[] };
export type PlanetTab = 'overview' | 'districts' | 'orbit' | 'data';
export type ActionName = 'build' | 'demolish' | 'research' | 'build-ship';
