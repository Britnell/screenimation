# Task: impress me

Working notes for the current big task, so work can continue after a context reset. General goals of the project are in `SPEC.md`.

## Rules

- Work on the local branch `impress-me`. Commit in small steps. Never push.
- The orchestrator divides the work and hands it to subagents. Subagents don't commit; the orchestrator reviews and commits.
- Don't start dev servers. The user's own run on ports 3000 and 4321, from this same folder, so keep the app working.
- Don't change existing animations, and don't delete any. Wave, maze and arms are the favourites, gates is liked too.
- Quality over quantity: leave out animations that aren't good.
- No time limit. Work until the list is done.

## Request

1. Much better menu, designed for touch, usable from any device. Full screen and stay awake go in it too.
2. About 8 new animations that repeat on every screen (at least 6 new in total).
3. About 4 new animations that are one big picture across all screens, like ripples. The hard bonus.
4. Shuffle, with seamless transitions between animations.
5. Colour modes: own colour, daylight (blue, cool white, neutral white, warm white, orange, red and really dark in the evening), and maybe another.
6. Palette: central hue, a light and a dark variation, maybe an even lighter and darker one, plus an accent with a slightly different hue.
7. `SPEC.md`: the goals and preferences that weren't written down anywhere.
8. Other missing features where they make sense. Surprise.

## Plan

- [x] Shared base: `palette()` and `setTone()` in `color.ts`, `settings.ts`, `catalog.ts`, `surface.ts`
- [x] Offline renderer (below)
- [x] Server and sync: one `settings` event, saved to disk, shuffle, colour modes, brightness, sleep timer, crossfade
- [x] Menu: patterns with previews, colour, screens, this device
- [x] Each screen: stars, tile (from your own drawing, was quilt), hilbert, moons, sunflower, blocks, rooms, weave
- [x] Across screens: gears, koi, tracks, metro
  - All 12 are finished, reviewed and in the catalog
- [x] Add the new patterns to `catalog.ts`, with preview images
- [x] Update `AGENTS.md`, run all 19 patterns and automatic shuffle in the simulator
- [x] Code review by a fresh subagent, nine bugs fixed. Build, type check and simulator pass

## Testing without a server

`/private/tmp/claude-501/s/044038515960/scratchpad/sim/render.mjs` runs a pattern on several simulated phones in headless Chromium and writes a contact sheet:
`node render.mjs maze --layout phones --times 1,20,60 --seed 2 --hue 210`. It's temporary, so it may be gone.

`/private/tmp/claude-501/s/044038515960/scratchpad/pagesim/` runs the real page on several simulated screens with the real server logic, also without ports. See its `README.md`.

## To tell the user at the end

- The sync update reloaded their server once, which reset hue, sizes and screen positions (they were only in memory). From now on they're saved.
- Wave still fills up from black, so it can be dark for a few seconds after switching to it. Not changed, as existing animations stay as they are.
- Nothing has been tested on a real old phone.
- `bun run build` puts syntax back that needs Chrome 85 (`??=`), whatever the es2019 target says. `bun run dev` is fine.
- Known and left: daylight is an hour off after a clock change until a screen joins or resizes.
