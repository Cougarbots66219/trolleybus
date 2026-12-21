<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.

## What Lovable manages

Rules outside this block are the project's own. Change the pieces below in
Lovable, not by hand. With the [Lovable MCP](https://mcp.lovable.dev)
connected, `send_message` asks Lovable to do it; otherwise ask the user to
use the editor.

- **Database.** Do not add or edit `supabase/migrations/` or `drizzle/`.
  Ask Lovable to change the schema.
- **Generated files.** Do not edit a file whose header says it is automatically
  generated.
- **AI gateway.** Keep model calls on Lovable's gateway, and keep
  `LOVABLE_API_KEY` out of browser code.
- **Connectors.** Lovable provides native connectors. `list_connectors` shows
  which are enabled; `get_connector_setup_url` only returns the dashboard link. When a
  connector is enabled, calls go through the connector gateway and need
  `LOVABLE_API_KEY`. When Lovable does not provide one, users can bring their
  own key and store it in Secrets.
- **Secrets.** Lovable manages them. Do not put secret values in the repo.
<!-- LOVABLE:END -->

## Trolleybus game

- The game is built on three.js with the `3d-game` skill. Before any change to the game, its rendering or its performance, small fixes included, read that skill when it is in your skill list. Why: flicker, freezes and lag in a three.js scene have causes that the obvious fix misses.

- **Sim / scene split.** `src/game/sim/` is plain TypeScript (no React, no three.js) and owns all rules: driving, pole tracking, dewiring, stops, fares. `src/game/scene/` only draws sim state; `src/game/ui/` is the DOM HUD. Why: the rules are unit-tested (`src/test/trolley-poles.test.ts`) and cannot be checked by eye in the sandbox.
- **One render pass owner.** `scene/WireCam.tsx` takes over rendering (`useFrame` priority 1): it draws the main view, then the cockpit wire-camera inset; its screen rectangle comes from `wirecam.ts`, shared with the HUD frame. Why: a second priority-1 `useFrame` would fight it.
- **One stepper.** `Stepper` in `src/game/Game.tsx` is the only place the sim, audio and one-shot effects advance. Per-frame state lives in `src/game/store.ts`, never in React state.
- **City model.** The uploaded city is pre-joined per block, meshopt-compressed and hosted as an asset pointer in `src/assets/models/`; `City.tsx` draws one copy per tile of the `TILES_X` x `TILES_Z` grid in `sim/world.ts` (odd columns and rows mirrored, clip planes at shared seams, outer sides uncut) and hides blocks beyond `viewRange` in `src/game/view.ts`, which also sets the fog distance. Why: the whole city is far too many triangles to draw at once. Road, building and shelter positions in `sim/world.ts` and `sim/city-data.json` were measured from that model: change them together.
- **Lines.** `sim/routes.ts` defines each line as corner crossings on the grid of wide roads (`GRID_AVENUES` x `GRID_STREETS`): out along a base road with jogs, round a one-way block loop at each end, back the same way. Only the links the lines use are wired (`wiredLink`, one entry per direction). `sim/lines.ts` derives each line's edge path and ordered stops; `sim/game.ts` serves stops in that order, one terminal-to-terminal trip per shift. Why: the owner wants long, thin Muni-style lines and few wired roads. Traffic is a fixed pool of cars recycled to lanes near the bus.
- **Bus lanes.** `sim/buslanes.ts` decides which wired lanes are painted red; `scene/BusLanes.tsx` only draws them. Why: the paint must follow the same lanes the wires do.
- **Stoplights.** `sim/signals.ts` owns the light cycle and per-game transit-priority phase shifts; only the sim stepper advances them. Cars, bus warnings, the HUD, left arrows, walkers and pedestrian heads must use the same effective crossing offset. Why: priority must shorten bus waits without conflicting greens or lamps that disagree with the rules.
- **Crossing control.** Every crossing, narrow or wide, has overhead signals from `sim/signals.ts`; lamp shaders consume its phase windows and effective offsets. `sim/signal-fixtures.ts` supplies shared pole positions for signals and street-name blades. Traffic must also obey narrow crossings between its graph junctions. Why: visible lights, signs and road-user behavior must agree throughout the mirrored city.
- **Bulge-outs.** `sim/lines.ts` selects terminal and shared-stop extensions; `sim/bulbs.ts` defines their geometry and the two-way stop corners. `scene/Bulbs.tsx` only draws them. A stop's `curb` is its actual boarding face, extended or original. Why: boarding, markers and passengers must agree with the physical sidewalk.
- **Training and stop requests.** `sim/training.ts` (`trainingCue`) words the instructor's prompts; the Stepper speaks them, the HUD shows them. `stopNeeded`/`mayPassStop` in `sim/game.ts` decide whether a stop may be driven past.
- **City model prep.** The model's own `TRAFFIC_SIGNAL` props (static, never changing) are stripped before the model is joined and compressed. Why: the owner called them fake lights.
- **Wire network.** Wires, guidance and traffic all come from `buildNetwork` in `sim/network.ts`; wire meshes are generated from the same edges the poles track, so never place wires by hand.
- **Dev hooks.** In dev, `window.__game` exposes the game, `sim(seconds, input)`, `place`, `dewire`; URL params `?start=1&lite=1&cam=chase|cockpit|poles|top|side&time=&weather=`. Check renders with `verify.py --renderer lavapipe` and `lite=1`: the full scene is too heavy for the sandbox's CPU renderer.

- **Transit center halls.** `sim/terminal.ts` connects the indoor bays to the route graph (`TERMINAL_LAYOUT`, `TERMINAL_CEILING`); `TERMINAL_SITES`, `TERMINAL_DOORS` and `terminalWalls` in `sim/world.ts` control the city shader cutouts, the wall colliders and the doorways. `scene/TransitCenter.tsx` draws walls from those boxes and paves roads along the terminal edges; `scene/Wires.tsx` hangs indoor wires from the ceiling. Why: the hall must replace the same buildings visually and physically, and its roads, doors and wires must follow one path. Lines enter a hall only from a lane their route passes, never by a `findPath` detour (it loops for km).

- **Road closures.** `sim/road-closures.ts` owns closed road footprints for graph connectivity, bus collisions, city/paint cutouts and the replacement reserve scenery. Why: a visually closed street must also be inaccessible to road traffic.
