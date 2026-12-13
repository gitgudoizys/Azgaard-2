import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Events } from "@/model/story/events";
import type { Regiment } from "./military-generator";
import { Siege } from "./siege-generator";
import { States } from "./states-generator";

const INFANTRY = {
  icon: "x",
  name: "infantry",
  rural: 0,
  urban: 0,
  crew: 1,
  attack: 1,
  defense: 1,
  speed: 4.3,
  range: 0,
  morale: 1,
  type: "melee",
  separate: 0
};

const setWorld = (points: number, burg: object = {}): void => {
  const regiment = {
    i: 0,
    name: "1st Regiment",
    a: points,
    u: { infantry: points },
    state: 1
  } as unknown as Regiment;
  globalThis.options = {
    map: {
      military: { units: [INFANTRY] },
      units: { population: { scale: 100, urbanization: { rate: 1 } } }
    }
  } as unknown as typeof options;
  globalThis.pack = {
    deals: [],
    events: [],
    cells: {
      i: [0, 1, 2, 3],
      h: [30, 30, 30, 30],
      state: [1, 2, 2, 2],
      burg: [0, 1, 0, 0],
      c: [[1], [0, 2], [1, 3], [2]]
    },
    burgs: [{ i: 0 }, { i: 1, name: "Ravenhold", cell: 1, state: 2, population: 5, ...burg }],
    states: [
      { i: 0, name: "Neutrals" },
      { i: 1, name: "Ardenia", military: [regiment] },
      { i: 2, name: "Vel" }
    ]
  } as unknown as typeof pack;
};

beforeEach(() => {
  setWorld(20);
  vi.spyOn(States, "setCells").mockImplementation(() => {});
  vi.spyOn(Events, "logAct").mockReturnValue(1);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Siege.storm", () => {
  it("takes the burg and the land around it for the stronger regiment", () => {
    const result = Siege.storm(1, 0, 1);

    expect(result).toMatchObject({ won: true, garrison: 10, attack: 2000, defense: 10 });
    expect(States.setCells).toHaveBeenCalledWith(1, [1, 2]);
    expect(Events.logAct).toHaveBeenCalledWith(
      "storm:1",
      expect.objectContaining({ name: "Ardenia storms Ravenhold from Vel" })
    );
    expect(pack.cells.state[1]).toBe(2); // the spy leaves the map as it was
    expect(pack.states[1].military![0].a).toBeLessThan(20); // the storm cost troops
  });

  it("leaves the burg with its state when the garrison holds", () => {
    setWorld(0.05);

    const result = Siege.storm(1, 0, 1);

    expect(result.won).toBe(false);
    expect(States.setCells).not.toHaveBeenCalled();
    expect(Events.logAct).not.toHaveBeenCalled();
  });

  it("refuses a capital and a burg of the same state", () => {
    setWorld(20, { capital: 1 });
    expect(() => Siege.storm(1, 0, 1)).toThrow("move the capital");

    setWorld(20, { state: 1 });
    expect(() => Siege.storm(1, 0, 1)).toThrow("already belongs");
  });
});
