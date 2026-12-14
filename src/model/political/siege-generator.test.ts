import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Pack } from "@/model/graph/pack-generator";
import { Events } from "@/model/story/events";
import { Journeys } from "@/model/story/journeys/journeys-generator";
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

const CAVALRY = { ...INFANTRY, name: "cavalry", speed: 12 };

const setWorld = (points: number, burg: object = {}): void => {
  const regiment = {
    i: 0,
    name: "1st Regiment",
    a: points,
    u: { infantry: points },
    state: 1,
    cell: 0,
    x: 0,
    y: 0
  } as unknown as Regiment;
  globalThis.options = {
    map: {
      military: { units: [INFANTRY, CAVALRY] },
      units: {
        population: { scale: 100, urbanization: { rate: 1 } },
        distance: { unit: "km", scale: 10 }
      }
    }
  } as unknown as typeof options;
  globalThis.pack = {
    deals: [],
    events: [],
    cells: {
      i: [0, 1, 2, 3],
      h: [30, 30, 30, 30],
      state: [1, 2, 2, 2],
      burg: [2, 1, 0, 0],
      c: [[1], [0, 2], [1, 3], [2]]
    },
    burgs: [
      { i: 0 },
      { i: 1, name: "Ravenhold", cell: 1, state: 2, population: 5, x: 10, y: 10, ...burg },
      { i: 2, name: "Home Keep", cell: 0, state: 1, population: 1, x: 0, y: 0 },
      { i: 3, name: "Far Keep", cell: 3, state: 1, population: 1, x: 100, y: 100 }
    ],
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

describe("Siege.march", () => {
  it("routes the march and times it at the pace of the slowest arm", () => {
    vi.spyOn(Pack, "findCell").mockReturnValue(0);
    vi.spyOn(Journeys, "findPath").mockReturnValue({
      points: [
        [0, 0, 0],
        [10, 10, 1]
      ],
      distance: 10
    });

    const march = Siege.march(1, 0, 1);

    expect(march).toMatchObject({ distance: 100, speed: 4.3 });
    expect(march.hours).toBeCloseTo(100 / 4.3, 4);
    expect(march.label).toContain("100 km");
    expect(Journeys.findPath).toHaveBeenCalledWith(0, 1, "land");
  });

  it("refuses a burg of the regiment's own state", () => {
    setWorld(20, { state: 1 });
    expect(() => Siege.march(1, 0, 1)).toThrow("already belongs");
  });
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

  it("holds the land as a conquest until its allegiance becomes one", () => {
    Siege.storm(1, 0, 1);
    const burg = pack.burgs[1];

    expect(burg).toMatchObject({ allegiance: "mixed", occupiedBy: 1, formerState: 2 });
    expect(burg.conqueredCells).toEqual([1, 2]);
    expect(Siege.getOccupiedCells().get(1)).toEqual({ by: 1, from: 2 });

    Siege.setAllegiance(1, "one");

    expect(pack.burgs[1].allegiance).toBe("one");
    expect(Siege.getOccupiedCells().size).toBe(0);
    expect(Events.logAct).toHaveBeenCalledWith(
      "annex:1",
      expect.objectContaining({ name: "Ravenhold becomes part of Ardenia" })
    );
  });

  it("leaves the burg with its state when the garrison holds", () => {
    setWorld(0.05);

    const result = Siege.storm(1, 0, 1);

    expect(result.won).toBe(false);
    expect(States.setCells).not.toHaveBeenCalled();
    expect(Events.logAct).not.toHaveBeenCalled();
    expect(pack.burgs[1].allegiance).toBeUndefined();
  });

  it("refuses a capital and a burg of the same state", () => {
    setWorld(20, { capital: 1 });
    expect(() => Siege.storm(1, 0, 1)).toThrow("move the capital");

    setWorld(20, { state: 1 });
    expect(() => Siege.storm(1, 0, 1)).toThrow("already belongs");
  });
});

describe("Siege.getRetreatBurg", () => {
  it("finds the nearest burg of the regiment's state", () => {
    expect(Siege.getRetreatBurg(1, 1, 1)?.name).toBe("Home Keep");
    expect(Siege.getRetreatBurg(1, 90, 90)?.name).toBe("Far Keep");
  });
});
