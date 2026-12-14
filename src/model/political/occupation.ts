// Land a state holds but has not fully annexed: a burg is "mixed" after a storm and "one" once the user makes it so
import type { Burg } from "./burgs-generator";

export interface Occupation {
  by: number; // the state that holds the land now
  from: number; // the state the land was taken from
}

/** Cells held by conquest, with the state that took them and the state they were taken from */
export function getOccupiedCells(): Map<number, Occupation> {
  const occupied = new Map<number, Occupation>();
  for (const burg of pack.burgs ?? []) {
    if (!burg?.i || burg.removed || burg.allegiance !== "mixed") continue;
    if (!burg.occupiedBy || !burg.formerState) continue;
    for (const cell of burg.conqueredCells ?? []) occupied.set(cell, { by: burg.occupiedBy, from: burg.formerState });
  }
  return occupied;
}

/** Whether a burg was taken in war and is not fully part of its state yet */
export const isOccupied = (burg: Burg): boolean => burg.allegiance === "mixed" && Boolean(burg.occupiedBy);
