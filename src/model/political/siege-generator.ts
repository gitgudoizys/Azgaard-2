import { sum } from "d3";
import { Pack } from "@/model/graph/pack-generator";
import type { Burg } from "@/model/political/burgs-generator";
import { Events } from "@/model/story/events";
import { Journeys } from "@/model/story/journeys/journeys-generator";
import { getDistanceUnit, getDistanceUnitRatio, getPeople } from "@/model/units";
import type { JourneyPoint } from "@/types/journey";
import { t } from "@/utils/i18n";
import { rn } from "@/utils/number-utils";
import { Military, type Regiment } from "./military-generator";
import { getOccupiedCells } from "./occupation";
import { States } from "./states-generator";

const GARRISON_SHARE = 0.02; // of a burg's people, the troops it can raise for its walls
const WALLS = 1; // how much stronger walls make the garrison
const CITADEL = 0.4; // and a citadel on top of them
const MOST_LOSSES = 0.5; // of a regiment, the share a storm can cost it
const LEAST_LOSSES = 0.02;
const MARCH_HOURS_PER_DAY = 8; // an army on the road rests at night
const FALLBACK_SPEED = 4; // km/h, when no unit of the regiment knows its own speed

export interface StormResult {
  burg: string;
  won: boolean;
  garrison: number; // troops the burg stood with
  attack: number; // power of the regiment
  defense: number; // power of the garrison
  losses: number; // troops the regiment lost
}

export interface March {
  points: JourneyPoint[]; // the road, as the Journey tool draws it
  distance: number; // length in the map's distance unit
  speed: number; // km/h of the slowest arm
  hours: number; // hours on the road
  elapsedHours: number; // calendar hours, rests included
  label: string; // "24 km, 1d 4h"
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

  /** The slowest unit sets the pace of the march */
  getMarchSpeed(regiment: Regiment): number {
    const speeds = (options.map.military?.units ?? [])
      .filter(unit => (regiment.u[unit.name] ?? 0) > 0)
      .map(unit => unit.speed)
      .filter(speed => speed > 0);
    return speeds.length ? Math.min(...speeds) : FALLBACK_SPEED;
  }

  /** The road from a regiment to a burg, with how far it is and how long the march takes */
  march(stateId: number, regimentId: number, burgId: number): March {
    const regiment = this.getRegiment(stateId, regimentId);
    const burg = this.getBurg(burgId);
    if (burg.state === stateId) throw new Error(`${burg.name} already belongs to ${pack.states[stateId].name}`);

    const from = Pack.findCell(regiment.x, regiment.y) ?? regiment.cell;
    if (from === undefined) throw new Error(`${regiment.name} is not on the map`);
    const route = Journeys.findPath(from, burg.cell, regiment.n ? "water" : "land");
    if (route.errorCode || !route.points.length) {
      throw new Error(route.warning ?? t("No route to {{burg}}", { burg: burg.name! }));
    }

    const distance = route.distance * options.map.units.distance.scale;
    const speed = this.getMarchSpeed(regiment);
    const hours = speed > 0 ? distance / (speed * getDistanceUnitRatio()) : 0;
    const elapsedHours = Journeys.getElapsedHours(hours, MARCH_HOURS_PER_DAY);
    const label = `${rn(distance, 0)} ${getDistanceUnit()}, ${Journeys.formatTravelTime(elapsedHours)}`;
    return { points: route.points, distance, speed, hours, elapsedHours, label };
  }

  /**
   * Storm a burg with a regiment. The stronger force holds the field.
   * A won storm gives the burg and the land around it to the regiment's state,
   * and the state holds them as a conquest until the burg's allegiance becomes "one".
   */
  storm(stateId: number, regimentId: number, burgId: number, march?: March): StormResult {
    const state = pack.states[stateId];
    if (!stateId || !state || state.removed) throw new Error(`State ${stateId} does not exist`);
    const regiment = this.getRegiment(stateId, regimentId);
    const troops = Military.getTroops(regiment.a);
    if (!troops) throw new Error(`${regiment.name} has no troops to storm with`);

    const burg = this.getBurg(burgId);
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

    // the land is held, not annexed: it keeps the marks of the war until the burg's allegiance is "one"
    if (burg.allegiance !== "mixed") burg.formerState = owner;
    burg.allegiance = "mixed";
    burg.occupiedBy = stateId;
    burg.conqueredCells = [...new Set([...(burg.conqueredCells ?? []), ...taken])];

    const defender = pack.states[owner];
    const road = march ? t(" The march was {{march}}.", { march: march.label }) : "";
    Events.logAct(`storm:${burgId}`, {
      name: `${state.name} storms ${burg.name}${defender?.i ? ` from ${defender.name}` : ""}`,
      states: defender?.i ? [stateId, owner] : [stateId],
      tag: "conquest",
      note: `${t("The burg changed hands. Land taken: {{cells}} cells.", { cells: taken.length })}${road}`
    });
    return result;
  }

  /** Make a conquered burg fully part of its state, or mark it as a conquest again */
  setAllegiance(burgId: number, allegiance: "one" | "mixed"): void {
    const burg = this.getBurg(burgId);
    const state = pack.states[burg.occupiedBy ?? burg.state ?? 0];
    if (allegiance === "mixed") {
      if (!burg.formerState || !burg.conqueredCells?.length) throw new Error(`${burg.name} was not taken in war`);
      burg.allegiance = "mixed";
      return;
    }
    if (burg.allegiance !== "mixed") return;

    burg.allegiance = "one";
    const states = [burg.state, burg.formerState].filter((id): id is number => Boolean(id));
    Events.logAct(`annex:${burgId}`, {
      name: `${burg.name} becomes part of ${state?.name ?? pack.states[burg.state ?? 0]?.name}`,
      states: [...new Set(states)],
      tag: "conquest",
      note: t("The conquest is over: the burg and its land are fully part of the state.")
    });
  }

  /** The nearest burg of a state, where a beaten regiment falls back */
  getRetreatBurg(stateId: number, x: number, y: number): Burg | undefined {
    let nearest: Burg | undefined;
    let distance = Infinity;
    for (const burg of pack.burgs ?? []) {
      if (!burg?.i || burg.removed || burg.state !== stateId) continue;
      const span = Math.hypot(burg.x - x, burg.y - y);
      if (span >= distance) continue;
      distance = span;
      nearest = burg;
    }
    return nearest;
  }

  /** The cells held by conquest, for the map to mark */
  getOccupiedCells() {
    return getOccupiedCells();
  }

  private getRegiment(stateId: number, regimentId: number): Regiment {
    const state = pack.states[stateId];
    if (!stateId || !state || state.removed) throw new Error(`State ${stateId} does not exist`);
    const regiment = state.military?.find(({ i }) => i === regimentId);
    if (!regiment) throw new Error(`Regiment ${stateId}-${regimentId} does not exist`);
    return regiment;
  }

  private getBurg(burgId: number): Burg {
    const burg = pack.burgs[burgId];
    if (!burg?.i || burg.removed) throw new Error(`Burg ${burgId} does not exist`);
    return burg;
  }
}

export const Siege = new SiegeModule();
