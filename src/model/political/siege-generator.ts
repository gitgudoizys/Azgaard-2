import { sum } from "d3";
import { Events } from "@/model/story/events";
import { getPeople } from "@/model/units";
import { rn } from "@/utils/number-utils";
import type { Burg } from "./burgs-generator";
import { Military } from "./military-generator";
import { States } from "./states-generator";

const GARRISON_SHARE = 0.02; // of a burg's people, the troops it can raise for its walls
const WALLS = 1; // how much stronger walls make the garrison
const CITADEL = 0.4; // and a citadel on top of them
const MOST_LOSSES = 0.5; // of a regiment, the share a storm can cost it
const LEAST_LOSSES = 0.02;

export interface StormResult {
  burg: string;
  won: boolean;
  garrison: number; // troops the burg stood with
  attack: number; // power of the regiment
  defense: number; // power of the garrison
  losses: number; // troops the regiment lost
}

class SiegeModule {
  /** Troops a burg can raise to hold its own walls */
  getGarrison(burg: Burg): number {
    return Math.round(getPeople(0, burg.population ?? 0) * GARRISON_SHARE);
  }

  /** What the garrison fights with behind its walls */
  getDefensePower(burg: Burg): number {
    return this.getGarrison(burg) * (1 + (burg.walls ? WALLS : 0) + (burg.citadel ? CITADEL : 0));
  }

  /**
   * Storm a burg with a regiment. The stronger force holds the field.
   * A won storm gives the burg and the land around it to the regiment's state.
   */
  storm(stateId: number, regimentId: number, burgId: number): StormResult {
    const state = pack.states[stateId];
    if (!stateId || !state || state.removed) throw new Error(`State ${stateId} does not exist`);
    const regiment = state.military?.find(({ i }) => i === regimentId);
    if (!regiment) throw new Error(`Regiment ${stateId}-${regimentId} does not exist`);
    const troops = Military.getTroops(regiment.a);
    if (!troops) throw new Error(`${regiment.name} has no troops to storm with`);

    const burg = pack.burgs[burgId];
    if (!burg?.i || burg.removed) throw new Error(`Burg ${burgId} does not exist`);
    if (burg.state === stateId) throw new Error(`${burg.name} already belongs to ${state.name}`);
    if (burg.capital) throw new Error(`${burg.name} is a capital; move the capital before you storm it`);

    // both sides counted in troops: the regiment's power is in population points, the garrison in men
    const attack = Military.getRegimentPower(regiment) * options.map.units.population.scale;
    const defense = this.getDefensePower(burg);
    const won = attack >= defense;
    const share = Math.min(MOST_LOSSES, Math.max(LEAST_LOSSES, (defense / attack) * 0.25));
    const losses = Math.round(troops * share);

    for (const unit in regiment.u) regiment.u[unit] = rn(regiment.u[unit] * (1 - share), 4);
    regiment.a = sum(Object.values(regiment.u));

    const result = { burg: burg.name!, won, garrison: this.getGarrison(burg), attack, defense, losses };
    if (!won) return result;

    const { cells } = pack;
    const owner = burg.state ?? 0;
    const taken = [burg.cell, ...cells.c[burg.cell].filter(cell => cells.state[cell] === owner && cells.h[cell] >= 20)];
    States.setCells(stateId, taken);

    const defender = pack.states[owner];
    Events.logAct(`storm:${burgId}`, {
      name: `${state.name} storms ${burg.name}${defender?.i ? ` from ${defender.name}` : ""}`,
      states: defender?.i ? [stateId, owner] : [stateId],
      tag: "conquest"
    });
    return result;
  }
}

export const Siege = new SiegeModule();
