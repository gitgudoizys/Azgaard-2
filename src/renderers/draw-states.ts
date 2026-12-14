import { color as d3Color } from "d3";
import { getOccupiedCells } from "@/model/political/occupation";
import type { Layer } from "@/renderers/layer";
import { log } from "@/utils/logger";
import { ensureEl } from "@/utils/node-utils";
import { getIsolines } from "@/utils/path-utils";
import { buildFillPaths } from "./isoline-fills";

const STRIPES = /* html */ `<defs>
  <pattern id="occupationStripes" patternUnits="userSpaceOnUse" width="8" height="8" patternTransform="rotate(45)">
    <line x1="4" y1="0" x2="4" y2="8" stroke="#8a8a8a" stroke-width="3" />
  </pattern>
</defs>`;

/** Grey stripes over land held by conquest: it shows the new owner's colour underneath */
function getOccupationPath(): string {
  const occupied = getOccupiedCells();
  if (!occupied.size) return "";
  const isolines = getIsolines(pack, cellId => (occupied.has(cellId) ? "occupied" : null), { fill: true });
  const fill = isolines.occupied?.fill;
  return fill
    ? `${STRIPES}<path d="${fill}" fill="url(#occupationStripes)" opacity="0.55" pointer-events="none"/>`
    : "";
}

export function drawStates(layer: Layer): void {
  log.time("drawStates");
  const { cells, states } = pack;

  const renderHalo = options.app.performance.stateHalos;
  const isolines = getIsolines(pack, cellId => cells.state[cellId], { fill: true, waterGap: true, halo: renderHalo });

  const clipPaths: string[] = [];
  const haloPaths: string[] = [];
  if (renderHalo) {
    for (const [index, { halo }] of Object.entries(isolines)) {
      const haloColor = d3Color(states[+index].color!)?.darker().hex() || "#666666";
      clipPaths.push(/* html */ `<clipPath id="state-clip${index}"><use href="#state${index}"/></clipPath>`);
      haloPaths.push(
        /* html */ `<path id="state-border${index}" d="${halo}" clip-path="url(#state-clip${index})" stroke="${haloColor}"/>`
      );
    }
  }

  layer.getChild("statesBody").innerHTML = buildFillPaths("state", isolines, index => states[index].color!);
  layer.getChild("statesOccupation").innerHTML = getOccupationPath();
  ensureEl("statePaths").innerHTML = clipPaths.join("");
  layer.getChild("statesHalo").innerHTML = haloPaths.join("");

  log.timeEnd("drawStates");
}
