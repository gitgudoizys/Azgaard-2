# Rebuilding Azgaar's Fantasy Map Generator from scratch

This guide explains how the code works and how you would build it again, step by step. It is written for someone who can read code but has never seen this project.

Read the steps in order. Each step says:

- what to build;
- how the current code does it;
- how hard the step is, and roughly how long it takes;
- how to check that it works.

The end goal is a browser app. It makes a fantasy world from a seed. The world stays the same for the same seed. The user can edit it, and save it as one file.

---

## Before you start: a small glossary

These words appear everywhere. Learn them first.

| Word | Meaning here |
| ---- | ------------ |
| **Grid** | The first map graph: a regular net of cells that covers the whole map, sea included. Holds terrain and climate only. |
| **Pack** | The second map graph: a net of cells that keeps only the places that matter. It is denser at the coast and empty in deep sea. Nearly everything else is stored here. |
| **Cell** | The smallest piece of map. A cell is a polygon, not a square. |
| **Burg** | A settlement: a village, town or city. The app's word for it. |
| **State** | A country. It owns cells and burgs. |
| **Regiment** | A military unit of a state. |
| **Seed** | A number that makes the random results repeatable. |
| **`pack.cells.g`** | For each pack cell, the id of the grid cell it came from. The only safe bridge from `pack` to `grid`. |

Two facts make the rest easier:

1. There are two world objects in memory, `grid` and `pack`. They are global variables, not parameters.
2. A saved `.map` file is a set of text records. On load, the code rebuilds the graph from saved points, then fills the arrays.

---

## 0. The five ideas that explain the whole codebase

Read these first. Every file follows from them.

1. **Two global graphs hold the world.** `grid` is the raw Voronoi graph. `pack` is the second graph, built only from the cells that matter. Most data is keyed by a `pack` cell id. Only terrain and climate live on `grid`.
2. **The generation order is a dependency graph.** Generators do not call each other. They read and write the two globals. So a step needs every earlier step that writes the fields it reads. The order is declared once as data in `src/model/generation-pipeline.ts`.
3. **State uses structure-of-arrays.** Cell data sits in parallel typed arrays: `pack.cells.h`, `pack.cells.biome`, `pack.cells.state`, and so on. There is no array of cell objects. This saves memory and time.
4. **Style is data, the SVG is a projection.** One `styles` record says how the map looks. Renderers read it. Nothing reads a style value back from the drawing.
5. **Everything is one save array.** A `.map` file is a flat list of records joined with line breaks, plus an embedded SVG as a safety copy. On load, the code rebuilds the graph, then fills the arrays from the records.

Think of it as MVC:

- `src/model/` is the model.
- `src/renderers/` and `src/ui/` are the view.
- `src/controllers/` is the controller.
- `src/app/` connects everything.

Imports point one way only:

```text
app → controllers/services → ui → renderers → model → utils/types/data
```

If a model file imports a controller, you have a bug.

---

## 1. Set up the project shell

**What to build**

- Node 24, npm, Vite, TypeScript in strict mode, Biome for lint and format.
- `src/` as the Vite root. `public/` for static files. Alias `@` to `src/`.
- `src/index.html` holds the app shell and the map SVG skeleton. Dialogs are not in it.
- A small `main.ts` that loads the interface language first, then imports the app.

**How the current code does it**

`vite.config.ts` sets `root: "./src"`, `base: "/Fantasy-Map-Generator/"`, the `@` alias, one chunk per icon set, and three small plugins:

- `slimEnglish` drops English strings where the key equals the text, so `t()` can fall back to the key.
- `preloadApp` adds `modulepreload` links so app chunks download while the locale loads.
- `latestUpdate` turns the newest file in `docs/updates/` into a virtual module.

`tsconfig.json` is strict, `noEmit`, `moduleResolution: "bundler"`, `noUnusedLocals`, `noUnusedParameters`.

`main.ts` reads the stored language, sets `<html lang>`, loads the strings, then imports `./app` with a dynamic import. So the map code starts after the text is ready.

**Why the order matters**

If a module draws text before the strings load, the first frame shows untranslated text.

**How hard is it?** 2/5. About half a day.

Vite and TypeScript do the hard parts. The only trap is the base path. The dev server serves the app at `/Fantasy-Map-Generator/`, not at `/`.

**Check**

- `npm run dev` serves an empty shell at the base path.
- `npm run build` makes `dist/`.

**Today's choices**

Vite 8, TypeScript 5.9, Biome 2, Vitest 5, Playwright 1.64. You can replace the test tools. Do not replace Vite or TypeScript: the module graph and the lazy-import pattern depend on both.

---

## 2. Define the state containers

**What to build**

Two types, `GridGraph` and `PackedGraph`, and two module globals:

```ts
globalThis.grid = {} as GridGraph;
globalThis.pack = {} as PackedGraph;
```

`options` (settings) and `styles` (appearance) are also global. Everything else is imported.

**What goes where**

`grid`:

- `sampling`, `spacing`, `cellsX`, `cellsY`
- `points`: `[x, y]` for each lattice slot, in rows
- `boundary`: off-map points that clip the edge cells
- `cells`: `i` (indexes), `c` (neighbours), `v` (vertices), `b` (border flag), plus `h` (height), `t` (terrain type), `f` (feature id), `temp`, `prec`
- `vertices`: `p` (coordinates), `c` (adjacent cells), `v` (neighbouring vertices)
- `features`: islands, lakes, oceans

`pack`:

- its own `cells` and `vertices`
- `cells.g`: the parent grid cell of each packed cell
- per-cell arrays for biome, culture, state, province, religion, river, flux, population, market, good, development, prosperity, routes
- entity arrays: `burgs`, `states`, `cultures`, `religions`, `provinces`, `rivers`, `routes`, `markets`, `deals`, `zones`, `markers`, `relief`, `labels`, `journeys`, `events`, `legends`, `measurers`, `ice`, `biomes`, `features`

**Rules that keep it sane**

- Index 0 of every entity array is a placeholder. Real ids start at 1.
- Arrays that may pass 65k entries are `Uint32Array`. Others are `Uint16Array`. Heights are `Uint8Array` in `[0, 100]`.
- Save only real data. Rebuild lookups (quadtrees, indexes) when needed.
- Never store a copy of the world. Change data through the module that owns it.

**How hard is it?** 2/5. One day.

The work is typing and discipline, not clever code. If you skip the placeholder rule, you will hunt off-by-one bugs for weeks.

**Check**

A unit test can set `pack = {...}` and `grid = {...}`, then call a generator with no DOM present. That is the point of the split.

---

## 3. Build the graph

This is the foundation. Do not continue until a generated graph draws clean polygons.

**How hard is it?** 4/5. Three to five days.

Delaunay and Voronoi are the hard part. Use a library. Do not write your own.

### 3.1 The lattice

`src/model/graph/lattice.ts`

- Support at least the square lattice. The real code also has pointy hex, flat hex, diamond and triangle.
- Parameters: `width`, `height`, `spacing`, `jitter`, `sampling`.
- `spacing = sqrt(width * height / points)`, so each cell covers about `spacing²`.
- Place one point per slot, then move it by a random offset up to `jitter × half the neighbour distance`. Clamp to the map. Round to 2 decimals.
- Square lattices jitter on both axes. Other lattices jitter inside a circle so neighbours stay apart.
- Build `boundary`: off-map points that cut the outer cells. The square grid uses points along the edges every two spacings. Other samplings use two rings of lattice slots outside the map.

Keep the random stream stable. Always draw the same number of random values per point, even if you do not use one. A changed stream changes every map with the same seed.

### 3.2 Delaunay and Voronoi

`src/model/graph/voronoi.ts`

- Run `delaunator` on `points.concat(boundary)`.
- Walk the half-edge structure. For each point, collect the edges around it. Each edge maps to a triangle. The triangle's circumcenter is a Voronoi vertex. The triangle's points are the cell's neighbours.
- A cell is a border cell when its edge count differs from its neighbour count, because boundary points are filtered out.
- Return `cells.v`, `cells.c`, `cells.b`, `cells.i` and `vertices.p/.c/.v`.

Do not write your own Delaunay. `delaunator` is fast and proven. The Voronoi conversion is about 100 lines of index math. Port it as-is.

### 3.3 Lookup

`Grid.findCell(x, y)`:

1. Guess the lattice slot.
2. Walk to the closest neighbour until no neighbour is closer.
3. On border cells, search a few rings around, because the boundary points cut the walk.

`Grid.findAll(x, y, radius)` uses rings of neighbours. `Grid.getPolygon(id)` maps vertex ids to points.

On `pack`, lookups go through one cached d3 `quadtree` per graph. The tree is rebuilt when the points array is replaced. `Pack.findCell` returns `undefined` outside the map. `Pack.requireCell` throws a readable error.

**Check**

- Every cell has 3 or more neighbours.
- `cells.i.length === points.length`.
- A polygon from `vertices.p` closes and does not cross itself.
- A point inside the map finds its own cell.

### 3.4 Rebuild, do not save

A save keeps only `points` and `boundary`. `Grid.rebuildGraph` recomputes the Voronoi diagram on load. This keeps files small and lets the graph code change without breaking old saves. User vertex edits are stored separately as overrides, keyed by vertex id and matched by original coordinates.

---

## 4. Generate the heightmap

**How hard is it?** 3/5. Two to three days.

The code is not hard. Tuning the templates so the land looks good is the slow part.

`src/model/physical/heightmap-generator.ts`

**What to build**

- Templates: `continents`, `archipelago`, `atoll`, `peninsula`, `islands`, and similar. A template is data: a list of steps such as "add 3–5 hills of height 20–40 in the middle".
- Tool primitives: `Hill`, `Pit`, `Range`, `Trough`, `Strait`, `Mask`, `Invert`, `Add`, `Multiply`, `Smooth`.
- A blob spread: start at a cell, spread a height delta to neighbours with a power falloff and random noise. The falloff exponent grows with the cell count, so blobs keep a similar size at any resolution.
- A smoothing pass until the number of changed cells stays small.
- Sea level is 20. Land is `h >= 20`. Water is below.

**How it works**

`generate()` seeds Alea from `options.map.seed`, resets `Math.random`, and runs the template steps with that seed. It is the only async step in the pipeline. Large maps yield to the browser between tool passes so the splash screen can animate.

`HeightmapGenerator` keeps a private copy of the heights and a reference to the grid while the editor is open. `clearData()` drops both. A module-level reference would keep a replaced world alive.

**Determinism trap**

Every random draw must come from the same sequence for a given seed. Do not add a random call on one path only. Do not use `Date.now()`. This is why `getNameDevelopment` hashes a name instead of drawing a number in cultures.

**Check**

Same seed and settings produce byte-identical `grid.cells.h`. The sea covers a plausible share of the map.

---

## 5. Mark up the terrain

`Features.markupGrid()`, then `Grid.addDeepDepressionLakes()` and `Grid.openNearSeaLakes()`.

**How hard is it?** 2/5. One day.

Flood fill is simple. The two special cases below are the only tricky part.

- Flood-fill cells of the same land/water type into features. Assign `cells.f`.
- Set `cells.t`: `1` coast, `-1` lake shore, `-2` lake, `0` land.
- Name features. A depression that cannot drain becomes a lake: lower it to height 19, mark it as water, add a feature.
- A near-sea lake may break through if the barrier is low enough (limit 22). It becomes an ocean. This mimics real outburst floods.

The graph now has the topology that rivers and biomes will read.

---

## 6. Place the map on the globe and simulate climate

**How hard is it?** 3/5. Two days.

The formulas are known. You need care with the wind bands.

**Coordinates** (`src/model/physical/coordinates.ts`): combine the requested latitude/longitude with the template and the terrain. Write `options.map.geography`, then calculate the latitude/longitude box. `null` means automatic.

**Temperature** (`temperature-generator.ts`): each cell's temperature comes from its latitude and its altitude. Fill `grid.cells.temp`.

**Precipitation** (`precipitation-generator.ts`): pass winds over the map. Use a few wind bands from `options.map.climate.winds` and the map position. Add moisture over water. Drop it as rain when the air rises over mountains. Fill `grid.cells.prec`. `getWinds()` is pure, so the renderer can draw the arrows later.

Both steps only read `grid`. They never touch `pack`. Keep it that way.

---

## 7. Repack the graph

**How hard is it?** 3/5. Two days.

The idea is simple. The ordering rule it creates is the hardest rule in the project.

`src/model/graph/pack-generator.ts`

**Why**

The lattice is uniform. A coastline needs more detail than deep ocean. The pack keeps only the cells that carry map content and splits coastal cells that are too far apart.

**How**

1. Walk grid cells. Drop deep ocean points. Drop 3 of every 4 non-coastal lake points.
2. Keep land, coast, lake shore and lake points.
3. For coastal cells, add a midpoint between coastal neighbours that are far apart. The threshold shrinks as jitter grows.
4. Build a new Voronoi diagram from the kept points, reusing the same `boundary`.
5. Store `pack.cells.g`, the parent grid cell of every packed cell, and `pack.cells.h`, the copied height.
6. Compute `pack.cells.area` from the polygon area.

**Consequence**

After this step, every earlier `pack` cell index is invalid. Never write `pack` data before `regraph` in the full pipeline. Steps that run before it write `grid` only. This is the single most important ordering rule in the codebase.

**Check**

- `pack.cells.i.length < grid.cells.i.length`.
- Every packed cell has a valid `g`.
- The packed coastline follows the grid coastline.

---

## 8. Generate rivers

**How hard is it?** 4/5. Three to four days.

The model is easy. The edges are not: lakes, depressions, map borders and meanders.

`src/model/physical/river-generator.ts`

**The model**

Water enters every land cell as precipitation divided by a size modifier. Water flows downhill. Flux accumulates. When flux is large enough, the cell becomes a river.

**The algorithm**

1. Reset flux and river arrays. Seed from the map seed.
2. Sort land cells by height, high to low. Water moves from high to low, so one pass is enough.
3. Add precipitation to `cells.fl`.
4. For each cell, find the lowest neighbour, or the known haven. If the cell is a lake outlet and the lake has more inflow than evaporation, route the lake water out.
5. If the cell is already in a river with enough flux, follow it down. Otherwise start a new river.
6. Continue until the water reaches the sea, the map edge, or a lake. Off-map outlets use `-1`.
7. Fill `cells.r` (river id), `cells.fl` (flux), `cells.conf` (confluence flux).
8. Fill depressions first with a priority-flood pass, so water never gets stuck.

**Meanders**

River geometry is a meander curve, not a straight line: offset each point by a sine wave whose amplitude comes from flux and position. It is deterministic and seeded.

**Locked rivers**

`generate(allowErosion, locked)` takes rivers to keep. A locked river keeps its cells and flux. This is how the heightmap editor keeps user work.

**Names**

Rivers are named after cultures and features. Burgs are named after rivers. So naming order is: cultures → rivers → features → burgs → states.

---

## 9. Derive biomes

**How hard is it?** 2/5. Half a day.

`src/model/physical/biomes-generator.ts`

- A biome is a lookup from temperature, precipitation, height and moisture. River flux adds moisture.
- Biome definitions live in `src/data/biomes.ts`: name, color, habitability cost, icons.
- Write `cells.biome`. Keep `pack.biomes` as the catalogue.
- `generate()` builds a new catalogue. `define()` reuses the existing one. The erase path calls `define()`.

Also define feature groups and subtypes here. Rendering and naming read them.

---

## 10. Rank cells and place population

**How hard is it?** 2/5. One day.

`src/model/society/population-generator.ts`

`rankCells()` scores every land cell:

- biome habitability
- river flux
- elevation
- coastal access and safe harbour
- goods nearby

Write the score to `cells.s`. Convert the score to rural population in `cells.pop`, shaped by a distribution so a few cells hold most people.

Everything that places an entity reads this score. Cultures, burgs and states all start from high-scoring cells. So `rankCells` must run after `biomes` and `goods`, and before `cultures`.

---

## 11. Place cultures and expand them

**How hard is it?** 3/5. Two to three days.

The priority queue is the only real algorithm. Names take longer than you think.

`src/model/society/cultures-generator.ts`

**Placement**

1. Take a culture set: `european`, `asian`, `african`, `random`, and so on. Each entry has a name, a name base, a shield and a sort function.
2. Sort candidate cells by score, temperature fit and biome fit.
3. Pick the best cell not too close to an existing culture. Add the culture there with a random colour and expansionism value.
4. Locked cultures stay.

**Expansion**

Use a priority queue (`FlatQueue`, a typed-array binary heap):

- Push every culture center with priority 0.
- Pop the cheapest cell. For each neighbour, compute a cost: biome difference, height, water crossing, another culture's territory.
- Push the neighbour with `priority + cost`, capped at `cells * 0.6 * growthRate`.
- Assign `cells.culture`.
- Locked cultures keep their cells. The expansion fills around them.

Culture type changes the cost. Naval cultures cross water cheaply. Highland cultures pay for lowlands. Nomads pay for forests. Hunters pay for non-native biomes.

**Names**

`NameBases.loadUsed()` loads only the bases the map uses. `Names` builds words from a base: syllable rules plus a random walk. Culture names come first, then rivers, features, burgs and states, because each may be named after an earlier one.

---

## 12. Place burgs, states and provinces

**How hard is it?** 3/5. Three days.

Burgs and states are small algorithms. The order they run in is what matters.

### Burgs

`src/model/political/burgs-generator.ts`

1. Pick capitals first. Sort cells by score. Enforce a minimum distance between capitals with a quadtree. If placement fails, shrink the spacing and retry.
2. Place other burgs by population rank, with a preference for river mouths, coast and route crossings.
3. Set type, population, walls, citadel, port. A burg's cell is `burg.cell`. The cell's burg is `cells.burg`.

Burg population comes from the cell population plus a random multiplier. Capitals get a boost.

### States

`src/model/political/states-generator.ts`

1. Each capital founds a state with a culture, a colour, a coat of arms and a center.
2. Expand states with the same priority-queue method as cultures. The cost includes other states, mountains and water. Cells become `cells.state`.
3. Normalize: remove states with no cells, fix capitals, recompute centers.
4. Name states after their capital or culture. Add a form of government, a full name and a title.
5. Statistics: area, population, burgs, neighbours. Diplomacy and past wars come from relations data.
6. Provinces split a state with a second expansion from province centers. Capitals come first.

`States.merge()` and similar edits belong to the model class, not the editor. The editor calls the same method as the Assistant.

**Why the order is fixed**

Burgs need cultures and population. States need burgs. Provinces need states. Routes need burgs. Economy needs all of them. A change to one link must rebuild everything downstream.

---

## 13. Build routes and the economy

**How hard is it?** 4/5. One to two weeks.

Routes are easy. The economy is the largest and most entangled part of the project.

**Routes** (`src/model/economy/routes-generator.ts`): connect burgs with a cost-based path search over land and water. Prefer existing roads, river valleys and low heights. Store the path as cells in `pack.routes`, and a per-cell index in `cells.routes`.

**Goods** (`goods-generator.ts`): a fixed catalogue of goods with base prices and recipes. Place deposits on cells by biome and height. Keep an existing catalogue when the map has one.

**Markets** (`markets-generator.ts`): every burg of a certain size gets a market. Assign cells to the nearest market with a priority queue, `cells.market`.

**Production** (`production-generator.ts`): each market and burg makes goods from local resources, population and technology. Respect recipes and demand.

**Trade** (`trade.ts`, `trade-routes.ts`, `deals.ts`): match surplus and demand between markets, then route deals along roads. This drives the trade animation layer.

**Taxes** (`taxes.ts`): each state collects sales tax, poll tax and market fees. It spends its budget and keeps a treasury. A state with no money is in trouble.

The economy is a closed loop over the same cell graph. It reads `cells.biome`, `cells.pop`, `cells.market`, `state.culture`, `state.provinces` and `pack.routes`. If any of those change, rebuild the economy.

---

## 14. Add society, story and annotations

**How hard is it?** 3/5 for the whole group. Two to three days.

Each part is small. They are independent, so build them in any order after step 12.

- **Religions**: place a few by culture and biome, expand with a priority queue, then split into heresies and folk religions by development.
- **Development**: a per-cell technology score from culture, biome, coast, rivers and neighbours. State forms read it.
- **Military**: each state raises regiments from population and treasury. Regiments have a base cell and a type.
- **Zones**: named cell groups with a colour and a type: invasion, rebellion, plague. Expand from a center or from a border.
- **Markers**: point annotations with an icon, a note and a position.
- **Labels**: text attached to a state, a burg, a river or a user path. Default labels track their entity. Custom labels carry an SVG path and offset.
- **Journeys**: multi-leg routes with transports, dates and events.
- **Legends**: empty legend boxes placed by `legend-positions.ts`. `Legends.initiate()` adds the defaults.
- **Events**: a dated log of what happened. States write wars, capitals and reforms into it.

Keep each generator independent. Give each one a `regenerate()` that rebuilds only its own data.

---

## 15. Render the map

**How hard is it?** 4/5. One to two weeks.

One renderer is easy. Twenty renderers that stay fast on 100k cells are not.

### 15.1 The layers registry

`src/renderers/layer.ts`, `src/renderers/layers.ts`

A layer is one slot in the z-order:

```ts
new Layer({
  id: "rivers", // identity, SVG group id, saved layer id
  parent: "viewbox", // "viewbox" or "map"
  children: [], // permanent child groups
  permanent: false, // on from the start, never saved
  keepContent: false, // keep DOM when hidden
  icons: () => [...], // icon sets the renderer needs
  draw: drawRivers,
  erase: removeRivers
});
```

The registration order is the z-order, the init order and the draw order. One list, one source of truth. The active set and order save with the map.

Rules:

- `init()` creates missing groups, applies `data-layer` and static attributes, and ensures declared children.
- `show(id)` flips visibility and draws. `hide(id)` hides and drops content unless `keepContent`. `eraseAll()` runs every teardown.
- `restore(state)` sorts by the saved order, tolerates unknown ids, and slots new layers after their registration predecessor.
- Drawing uses the `Layer` handle, never a hand-written element id.

### 15.2 A renderer

A renderer reads `grid`, `pack` and `styles`, then writes one group.

- Build the markup as a string. Write it once with `innerHTML` or `insertAdjacentHTML`. Do not append nodes in a loop.
- Use d3 only for math: line generators, curves, colors, scales, quadtrees. Do not use data joins: they store a second copy of the data on every node.
- Merge cells of the same value into few large paths. Use `<use>` for repeated glyphs.
- Round coordinates.
- Never change world data. If drawing needs a fact that is missing, add it in a generator.
- A hidden layer should cost nothing. Remove its content, do not only hide it.

Split path math from DOM writes. `draw-coastline.ts` writes the SVG. `coastal-waves.ts` computes the wave dashes. The second file is pure and easy to test.

### 15.3 Zoom and size

The whole map zooms as one transform on `#viewbox`. Two mechanisms keep sizes right:

- Content that should grow slower than the map (labels, burg icons, markers) gets a `font-size` per layer along a curve in `ZOOM_CURVES`, then sizes itself in `%` or `em`.
- UI that must keep its screen size (handles, rulers, the regiment control) gets `--px = 1 / scale` on its container and sizes itself with `calc(N * var(--px))`.

Never divide by the current scale while drawing. The value is out of date after the next zoom.

### 15.4 The style record

`src/model/styles/styles-schema.ts`

- One zod schema declares the whole record. TypeScript types, defaults, load checks and the Style editor form all derive from it.
- The record is keyed by style element: a layer id, or `map`. Each element has `attrs` (SVG attributes), `options` (renderer inputs) and `groups` (named entries of the same shape).
- `Styles.parse` repairs a missing or invalid section from the defaults. So no read site needs a fallback.
- `StyleWriter.write` writes `attrs` onto the elements that were drawn, addressed by `data-layer` / `data-group`.

An optional WebGL path exists: `view-3d-renderer.ts` and three.js load only with the 3D view. The 2D SVG map stays the source of truth.

---

## 16. Build the UI and the controllers

**How hard is it?** 4/5. One to two weeks.

The patterns are simple. There are many screens, and each one must clean up after itself.

### 16.1 Composition root

`src/app/index.ts` imports every eager module in order, then binds the app commands. `lifecycle.ts` owns boot, generate, regenerate and the error dialog.

Boot order:

1. Stash an OAuth callback token from the URL.
2. Register the service worker, install the uncaught-error reporter.
3. Init the shell and fonts.
4. `Options.restore()`, then `await Options.fromIndexedDB()` for icons and name bases.
5. Sync option inputs, restore UI state, size the viewport, wire the map events.
6. Load URL parameters, or generate the first map.
7. Start autosave.

Generation order:

1. Set the graph size and seed.
2. `Options.randomize()` turns requests into concrete values.
3. Run `GenerationPipeline`.
4. Sync hatches, save options, draw, register the map.

`registerMap()` logs a summary and fires `map:generated`. Tests and scripts wait on that event.

### 16.2 Dialogs

- Build on open, destroy on close. `index.html` holds only the shell.
- A dialog clears its data references and timers on close.
- Wire handlers once. Gate one-time setup behind an init flag.
- Delegate events to a parent when many rows exist.
- Use a generation token or an `active` flag to stop async work after teardown.

### 16.3 Lazy registries

Controllers and services sit behind two proxies:

```ts
await Controllers.StatesOverview.open();
await Services.Save.toMachine();
```

`createRegistry` imports each module once, memoizes the promise, and makes every method async. TypeScript infers the real signatures. Markup never calls code: templates carry ids and `data-` attributes, and the module wires them.

This is the load-time design. A rarely used editor is a separate chunk until the user opens it.

### 16.4 Options and edit modes

Split settings by lifetime:

- `options.map` travels with the map and is saved in the `.map`.
- `options.generation` holds requests for the next map.
- `options.app` holds this browser's preferences.

`options.app.mode` names the active edit mode. While it is set, saving, loading, regeneration and other editors stay off. It is never saved, so a reload starts outside any mode.

Check and migrate options on load. Never read a setting from the DOM.

### 16.5 The console surface

`src/app/fmg.ts` builds `window.FMG`: live getters for `pack`, `grid`, `options`, `styles`; every model singleton; `Layers`; `Controllers`; `Services`; and a few commands. The app never reads it. Scripts and the Assistant do.

To wait for a map in a script: check `FMG.mapHistory.length > 0`, or listen for the `map:generated` event.

---

## 17. Persist the world

**How hard is it?** 3/5. Two to three days.

Saving is easy. Loading old files without breaking them takes care.

### 17.1 Save format

`src/services/io/save.ts`

A `.map` file is records joined with `\r\n`:

```text
params (version|license|date|seed|width|height|mapId)
options.map JSON
(deprecated)
biomes JSON
(deprecated)
SVG string
grid general JSON (spacing, cellsX, cellsY, boundary, points, features)
grid heights, precipitation, feature ids, terrain type, temperature
pack features, cultures, states, burgs
per-cell arrays: biome, burg, confluence flux, culture, flux, population, river, roads, score, state, religion, province
religions, provinces
rivers
fonts
markers, cell routes, routes, zones, ice, goods, markets, deals, market ids
measurers, labels, styles JSON, relief, layers state, graph overrides, journeys, legends
prosperity, development, events
```

Every record is explicit. A field written must be a field read back.

On save: drop transient layers (rulers, trade animation, editing handles), reset the viewbox transform, serialize a clone of the SVG, and round population to 4 decimals to save space.

### 17.2 Load

1. Check the version. If the file is older, run migrations.
2. Parse the records.
3. Replace `options.map` and `styles`.
4. Rebuild the grid from points and boundary, then restore heights, climate and features.
5. Repack with the stored `cells.g`, or a fresh pack, then restore the per-cell arrays.
6. Restore entities, layers and graph overrides.
7. Draw every active layer from data.

The loader assumes the current shape. It never back-fills fields that older maps lack.

### 17.3 Migrations

Only `src/services/io/auto-update.ts` handles old files. One `isOlderThan("x.y.z")` block per format change. A migration converts what the file holds. It never reruns a generator over user data.

### 17.4 Other storage

- Browser: quick save plus rotating autosaves in IndexedDB.
- Machine: File System Access API, with a download fallback.
- Dropbox and URL loading.
- SVG, PNG and JSON export.

---

## 18. Keep it fast and small

**How hard is it?** 3/5. Ongoing work, not one step.

These are design rules, not a later pass.

**Memory**

- Parallel typed arrays, never an object per cell.
- Real data only. Derived data is disposable.
- Change arrays in place. Use a real clone only for snapshots.
- Every module-level cache of `pack` or `grid` must be released when the world is replaced. The layers registry is the teardown seam.
- Cap undo history and session logs.
- Close dialogs. Do not leave them in the DOM.

**Compute**

- Full generate for a new world. Targeted `regenerateX()` for one change. Never rebuild the world to change one thing.
- Quadtrees for spatial queries, `FlatQueue` for cheapest-path growth. An O(n²) cell scan is a bug.
- Loop over index ranges of the typed arrays.
- Keep long work off the interaction path.

**DOM**

- Fewest nodes possible. One string, one write.
- Big merged paths.
- `<use>` and shared `<defs>`.
- Remove hidden layer content.
- Round coordinates.

**Measure**

Use `log.time` / `log.timeEnd` and `performance.measure` around every pipeline step and layer draw. Use the DevTools performance panel.

---

## 19. Test and ship

**How hard is it?** 2/5 to set up. Adding tests is continuous work.

Four levels, matching four risks:

1. **Unit tests (Vitest, node)**: pure functions, generators on small synthetic graphs, schema checks, migrations. Fast. Run on every change.
2. **DOM tests (Vitest browser)**: renderers and dialogs that need a real DOM. Kept out of the node run.
3. **Scenario tests (Vitest, slow)**: generate real maps, then restore and resample them. Fail on any broken cell id.
4. **End-to-end (Playwright)**: boot, generate, open an editor, save. Slow. Run in CI, not during normal work.

Build and deploy:

- `npm run build` runs `tsc`, the Vite build, and the PWA precache step.
- GitHub Actions: lint, unit tests, build, Playwright, then deploy `dist/` to GitHub Pages on `master`.
- Desktop: Electron wraps the same renderer with a different base path and no analytics or PWA code.
- Pre-commit: Biome plus version sync and asset stamps.

---

## 20. The order to build it in

Follow this order. Each milestone works and can be tested on its own.

| Milestone | Build | Done when | How hard |
| --------- | ----- | --------- | -------- |
| 1 | Shell, Vite, TS, alias, empty SVG | Dev server runs, build passes | 2/5 |
| 2 | Lattice, Delaunay, Voronoi, `Grid.prepare` | Cell polygons render | 4/5 |
| 3 | Heightmap templates and tools | A seed makes believable terrain | 3/5 |
| 4 | Features, lakes, temperature, precipitation | Coastlines and climate arrays are correct | 3/5 |
| 5 | Pack | Packed graph is denser at coasts, `cells.g` is valid | 3/5 |
| 6 | Rivers and biomes | Rivers reach the sea, biomes follow climate | 4/5 |
| 7 | Population ranking, cultures and expansion | Coloured culture map with sensible borders | 3/5 |
| 8 | Names, burgs, states, provinces | Named settlements and political map | 3/5 |
| 9 | Routes, goods, markets, production, taxes | Trade network and state treasuries | 4/5 |
| 10 | Layers, first five renderers, zoom | A map that looks like a map | 4/5 |
| 11 | Options, dialogs, lazy registry, edit modes | The user can change the world | 4/5 |
| 12 | Save and load, migrations, autosave | Round trip is byte-stable | 3/5 |
| 13 | Remaining renderers, style record, Style editor | Full visual control | 3/5 |
| 14 | Religion, military, zones, markers, labels, story | Full feature set | 3/5 |
| 15 | Export, 3D, Assistant, PWA, Electron | Release | 4/5 |

Do not skip milestone 6 or 7 to get to rendering early. A pretty renderer over a wrong graph hides every bug you will hit later.

**Total estimate for one experienced developer:** 4 to 6 months for a close copy. Six weeks for a small map that saves and loads.

---

## 21. Traps that will cost you days

1. **`pack` indices are invalidated by `regraph`.** Anything written to `pack` before it is lost.
2. **`cells.g` is the only bridge from pack to grid.** Do not assume the same id.
3. **Changing the random call count changes every map.** Keep the stream stable.
4. **The save array is positional.** Insert a record and every older file breaks. Append and migrate.
5. **Loaders assume the current shape.** All back-filling belongs in `auto-update.ts`.
6. **A cache of the old world keeps gigabytes alive.** Clear it when the world is replaced.
7. **A renderer that writes world data corrupts saves.**
8. **Drawing in a loop makes the map slow at 100k cells.** Build one string.
9. **Dialogs built once and never destroyed grow the session.** Build on open, destroy on close.
10. **Import direction is one-way.** A model that imports a controller breaks the layering and the chunk graph.
11. **`index.html` is a template, not a widget list.** Panels live in code.
12. **Edit mode must block save, load and regenerate.**
13. **The SVG in the save is a safety copy, not the source of truth.** Rebuild visuals from data.
14. **The map is one global world.** Every "regenerate" replaces it. Nothing may hold a stale reference.

---

## 22. Is this code good? An honest opinion

Short answer: yes, it is good code, and it is also unusual. You can change it, but you must first learn its two or three rules.

**What is strong**

- **The generation pipeline is data.** The order of steps sits in one list. That list is the dependency graph. A new step is one line, not a chain of calls. Most projects of this size fail at exactly this point.
- **The data layout is right.** Typed arrays, no objects per cell, one graph per concern. A map with 100k cells stays fast because of this.
- **The layering is real.** Model code never touches the DOM. Renderers never write data. The rule is enforced by habit and CI, and it holds.
- **The save format is honest.** One flat record list, read back field by field, with migrations in one file. Many "modern" apps do worse.
- **Tests target the risky parts.** Restore and resample tests catch broken cell ids, which is the classic failure here.

**What is weak**

- **The scale is heavy.** The battle system alone is thousands of lines and has its own vocabulary (morale, impetus, rehearsal). The economy is the same. A beginner needs weeks to read one subsystem.
- **Globals.** `grid`, `pack`, `options` and `styles` are read bare everywhere. That is fast to write and hard to change later. Making them explicit parameters would touch thousands of lines.
- **Comments are for experts.** Many comments explain why, not what. Good for the author, hard for a newcomer.
- **Some names are domain words**, not code words: "pack", "regraph", "experiment", "rehearsal". Use the glossary.
- **UI controllers are long.** `battle-screen.ts` is over 2,000 lines. One screen, one file is simple, but not easy to test.

**Is it too complex to meddle with?**

No. Complexity is concentrated, not spread. Three rules cover most changes:

1. Write world data in a model module. Do not write it in a controller or renderer.
2. If you change `pack` cell ownership, use `States.setCells`. It updates provinces, neighbours, poles and statistics for you.
3. After a data change, redraw the affected layers and call `refreshEditors()`.

**How hard is adapting it?**

| Change | Difficulty | Why |
| ------ | ---------- | --- |
| New map layer | Easy, 1–2 h | Follow an existing renderer and register a `Layer`. |
| New editor field | Easy, 1–2 h | Add a model setter, then a row in the editor. |
| New generator step | Medium, 1–2 days | Add a pipeline entry and keep the random stream stable. |
| Change the save format | Medium, 2–4 days | Append a record, write a migration, test an old map. |
| Change state ownership rules | Medium | `States.setCells` and provinces do most of the work. |
| Change `grid` / `pack` to parameters | Very hard | Thousands of call sites. Do not start here. |
| Change battle internals | Hard, weeks | Dense simulation with tuned numbers. Change one number, measure. |

**My advice:** treat it as a working engine with clear seams. Add features at the edges (controllers, new model functions, new layers). Avoid rewriting the middle. The middle works, and its tunings are the result of long testing.

---

## 23. Test run: storming a burg

This small feature was added as a test. It shows how to add a real map change in the code's own style.

**What it does**

A regiment can storm a burg of another state. The map first shows the road the army takes, with the distance and the days. You confirm the attack. If the regiment wins, it moves into the burg and the burg's land changes colour. The land is only a conquest at first: it has grey stripes and a thin border. You finish the conquest in the burg editor, where its allegiance changes from "mixed" to "one".

**Where the code is**

- Model: `src/model/political/siege-generator.ts` (`Siege.march`, `Siege.storm`, `Siege.setAllegiance`).
- Conquest data: `src/model/political/occupation.ts`.
- UI: the castle button in `src/controllers/political/military/regiment-editor.ts`, the Allegiance field in `src/controllers/political/burgs/burg-editor.ts`.
- Map marks: `src/renderers/draw-states.ts` (stripes) and `src/renderers/draw-borders.ts` (thin border).
- Test: `src/model/political/siege-generator.test.ts`.

**The rules**

- The march uses the same pathfinder as the Journey tool (`Journeys.findPath`), so the road follows terrain and real roads.
- March speed = the speed of the slowest unit in the regiment. The army moves at the pace of its slowest arm.
- A march day is 8 hours. The dialog shows the distance in your distance unit and the time in days and hours.
- Garrison troops = 2% of the burg's people. A walled burg doubles that power. A citadel adds 40%.
- Attack power = the regiment's troops, weighted by unit power and upkeep, the same way the military screens weigh them, counted in men.
- The attacker wins if its power is at least the defense power. There is no dice roll. That keeps the test run easy to predict.
- Losses = a share of the regiment, based on the two powers, from 2% to 50%. A weak garrison costs the attacker little.
- A win moves the regiment into the burg. A loss sends the survivors to the nearest burg of their own state.
- A capital cannot be stormed. Move the capital first. This matches the rule in `States.setCells`.
- The won burg and its land go through `States.setCells`. Provinces, state neighbours, statistics and poles update themselves.
- The state border stays where it was: the land keeps its old state for borders, and the conquest gets a thinner, dashed border.
- Grey stripes over the land show that the conquest is not official yet.
- Allegiance "one" ends the conquest: the stripes and the thin border go away, and the land is fully part of the state.
- Each step writes a Chronicle event: the storm, and later the annexation. Both carry the tag `conquest` and a note with the distance, the march time and the land taken.

**The steps**

1. Open the map and pick a state.
2. Open **Regiments Overview** and click the pencil on a regiment with troops.
3. Click the castle button. The cursor becomes a crosshair.
4. Click a burg of another state. The road appears on the map, and a window shows the distance and the march time.
5. Click **Storm**. A win moves the regiment into the burg and stripes the land. A loss sends the survivors home.
6. Open the burg editor. The header says where the land was taken from. Change **Allegiance** to "one" to finish the conquest.
7. Open the **Chronicle** to see both events.

**Limits of this test run**

- It does not open the battle screen. The full siege simulator is separate and much deeper.
- It is not a war declaration. Diplomacy stays as it is.
- It takes land only around the burg, not a whole province.
- The stripes and the thin border are drawing only. The state data already holds the land, as it must for the map to stay consistent.

That is enough to see the important thing: one small model function plus one controller hook changes the world safely.

---

## 24. How to run this version

You need Node 24 and npm.

**First time**

```bash
git clone <your-repo-url>
cd Azgaard-2
npm ci
npm run dev
```

Open the address that Vite prints. It looks like:

```text
http://localhost:5173/Fantasy-Map-Generator/
```

The base path matters. `http://localhost:5173/` alone does not open the app.

**Use it**

1. Wait for the first map. It generates on boot.
2. Open the burger menu, then **Regiments Overview** (or **Military** → **Regiments**).
3. Pick a state in the filter. Click the pencil next to a regiment with troops.
4. Click the castle button and then a burg of another state.
5. Check the road, the distance and the time, then click **Storm**.
6. Watch the state layer redraw: new colour, grey stripes, thin conquest border.
7. Open the burg editor and change **Allegiance** from "mixed" to "one".
8. Open the **Chronicle** to see the conquest events.

**Useful commands**

```bash
npm run dev        # development server with hot reload
npm run build      # type check, build, PWA precache
npm run preview    # serve the built app
npm run lint       # Biome check
npm run test       # unit tests (Vitest)
npm run test:scenarios   # slow real-map restore tests
```

Do not run `npm run test:e2e` casually. The Playwright tests are slow and can freeze a weak machine.

**Try it from the browser console**

Open DevTools on the running map:

```js
FMG.pack.burgs[1].name;                    // a burg
FMG.States;                                // model singleton
FMG.Layers.draw("states");                 // redraw one layer
```

**If the border does not change**

- The burg may be a capital. The toast says so.
- The burg may already belong to the regiment's state.
- The regiment may have no troops.
- You may have clicked a cell without a burg. Zoom in and click the town icon.
- No road may exist between the regiment and the burg. A fleet needs water, and land troops cannot cross the sea.
- Check that the state and border layers are visible.

**A safe way to test the world change**

1. Note the burg's state id: `FMG.pack.cells.state[FMG.pack.burgs[1].cell]`.
2. Storm the burg.
3. Check it again. The id should now be the attacker's state.
4. Save a `.map` file. Load it. The border must stay. If it does not, the change bypassed the save data, which is the main thing this test checks.
