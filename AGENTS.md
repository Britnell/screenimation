# Screenimation

Coordinated animations across multiple old phones. Each phone opens a local web page and shows colours or simple animations, kept in sync in real time so screens can react to each other (e.g. an object moving from one screen to the next).

Still exploring ideas: keep things simple and easy to iterate on.

## Stack

pnpm workspace, TypeScript, runs only on the local network.

- `server/`: Socket.IO server (port 3000), coordinates the phones. Node runs the TypeScript directly, no build step.
- `web/`: Astro app (port 4321), one page per animation, drawn with Canvas 2D (Paper.js).

## Shared canvas (`/paper`)

Goal: one big imagined canvas, with each phone showing its own cutout. Drawn with Paper.js.

- The big canvas is only a coordinate system. Never create a canvas that size: each phone's canvas is as big as its own screen, and the view is offset by the phone's position.
- `web/src/scripts/paper/canvas.ts` has everything shared: server connection, master, clock, layout and offsets, and the frame loop. `web/src/pages/paper.astro` only has the markup and styles.
- Each pattern is its own file in `web/src/scripts/paper/patterns/`: `next` makes the random choices (master only) and `draw` draws them. To add one, pass it to `play` and add it to the dropdown, both in `paper.astro`.
- Every phone runs the same scene code. The server only shares small state (screen sizes, positions), never images.
- Screens register their size in the `/paper` namespace. The server makes the largest one the master, and picks again whenever a screen joins, leaves or resizes, or when the master stops sending.
- Only the master makes random choices. It sends them when they happen (the next curtain or ripple: colours, shape, timing), not every frame. The server keeps the latest version for new screens and the next master.
- Every screen works out what to draw from those choices and the server's time, not from the previous frame, so slow phones don't drift.
- Tapping any screen opens a dropdown to change the pattern and a hue slider. All colours are variations of that hue, from `web/src/scripts/color.ts`.
- Curtain pattern: a new colour falls like a curtain with a wavy edge. Its shape is in fractions of the bounds around all screens, so it falls across them as one curtain and reaches lower screens later.
- A ripple is one point that sends out rings, with its own colour, ring width, gap, number of rings and speed. However many rings it has, it counts as one ripple.
- Ripples pattern: every few seconds a new ripple of 3 to 6 rings spreads slowly from a random point. Each ripple gets its own random colour, shared by all its rings. At most `maxRipples` (2 + the number of screens) are active, then a new one waits until one has left. Sizes and position are in CSS pixels, in the same coordinates as the screens. A ripple ends when its last ring passes the furthest corner of any screen (`reachFrom`, reusable for other radial patterns).
- Lava pattern: moves like a slow fire around the height of the centre point. There's no separate surface, only a crowd of flames that rise and sink with their own random heat, plus a few loose blobs that can detach. Everything also drifts sideways, slower than it rises and sinks. Close shapes flow together, because the outline is drawn around all their distances added up, not around each shape. `blend` sets how sticky it is. The heat only depends on the time (`fixedRandom` gives the same numbers on every screen), so the master only chooses the loose blobs.
- Tapping any screen also opens the layout: every screen as a small rectangle to drag into place. It's plain HTML, separate from the scene's canvas.
- The server keeps the positions (top left corners, in CSS pixels, y down) and sends them all on every change, with the bounds around them. The top left of the bounds is the origin, and each screen shows its number and offset from it in the corner.
- Separate from the origin, there's a centre point for radial animations and the lava level, dragged in the layout like the screens. The server sends it with the layout as `center`, in the same coordinates as the screens, so subtract the corner of the bounds. It's in the middle of all screens until someone moves it.
- Not built yet: correcting for screens with different pixel densities.

## Commands

- `pnpm install`
- `pnpm dev`: runs both. Phones open `http://<computer's local IP>:4321`.
