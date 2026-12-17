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

- **Sim / scene split.** `src/game/sim/` is plain TypeScript (no React, no three.js) and owns all rules: driving, pole tracking, dewiring, stops, fares. `src/game/scene/` only draws sim state; `src/game/ui/` is the DOM HUD. Why: the rules are unit-tested (`src/test/trolley-poles.test.ts`) and cannot be checked by eye in the sandbox.
- **One render pass owner.** `scene/WireCam.tsx` takes over rendering (`useFrame` priority 1): it draws the main view, then the cockpit wire-camera inset; its screen rectangle comes from `wirecam.ts`, shared with the HUD frame. Why: a second priority-1 `useFrame` would fight it.
- **One stepper.** `Stepper` in `src/game/Game.tsx` is the only place the sim, audio and one-shot effects advance. Per-frame state lives in `src/game/store.ts`, never in React state.
- **City model.** The uploaded city is pre-joined per block, meshopt-compressed and hosted as an asset pointer in `src/assets/models/`; `City.tsx` draws it four times, mirrored about `MIRROR_Z` and `MIRROR_X` with clip planes at the seams; `sim/world.ts` lists which roads are wired. Road, building and shelter positions in `sim/world.ts` and `sim/city-data.json` were measured from that model: change them together.
- **Wire network.** Wires, guidance and traffic all come from `buildNetwork` in `sim/network.ts`; wire meshes are generated from the same edges the poles track, so never place wires by hand.
- **Dev hooks.** In dev, `window.__game` exposes the game, `sim(seconds, input)`, `place`, `dewire`; URL params `?start=1&lite=1&cam=chase|cockpit|poles|top|side&time=&weather=`. Check renders with `verify.py --renderer lavapipe` and `lite=1`: the full scene is too heavy for the sandbox's CPU renderer.
