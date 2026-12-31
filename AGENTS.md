# Screenimation

Coordinated animations across multiple old phones. Each phone opens a local web page and shows colours or simple animations, kept in sync in real time so screens can react to each other (e.g. an object moving from one screen to the next).

Still exploring ideas: keep things simple and easy to iterate on.

## Stack

Bun workspace, TypeScript, runs only on the local network.

- `server/`: Socket.IO server (port 3000), coordinates the phones. Bun runs the TypeScript directly, no build step.
- `web/`: Astro app (port 4321), drawn with Canvas 2D (Paper.js).

## The app (`/app`)

`/app` is the only route that matters: all work happens there. `/` is just the start page that links to it. `/color` and `/socket` were first tests: ignore them, and don't build on them or use them as examples.

All phones together act as windows onto one big picture, and each phone draws only the part it covers. What it's for and how it should feel is in `SPEC.md`: read that before making or changing an animation.

- **Coordinates:** all screens share one coordinate system, in pixels with y down. Each screen has a position in it, set by dragging the screens in the menu (tap any screen to open it). A phone shifts its drawing by its own position, so a shape can move from one screen to the next.
- **Scale:** every screen has its own scale, to make up for different pixel densities, so things look equally large on all of them. It's adjusted in the rearranging view, while every screen shows a grid (`app/grid.ts`). `canvas.ts` applies it once for all patterns, as the zoom of the Paper.js view, and the sizes in `layout` and `view` already include it. Patterns only have to draw in the coordinates of the view. Those with their own image use `surface.ts`, or multiply its resolution by `paper.view.zoom`, or it's blurry. Each device keeps its scale in its local storage. The size settings are separate: they change a pattern on all screens.
- **Groups:** screens can be grouped in the rearranging view, and act as one screen then. Patterns with `grouped: true` (so far maze, marbling, lava, moons, bauhaus, hilbert and blocks) use `groups` instead of `layout`: 0, 0 is the middle of the group, and every group shows the same picture. The other patterns ignore groups. The server remembers the group of each browser tab, with its position.
- **Sync:** every phone runs the same animation code. The server picks the fastest screen as the master, which makes the random choices (e.g. where a ripple starts, and when). The server passes those on to all screens, never images or frames.
- **Timing:** each phone works out what to draw from those choices and the server's clock, not from its previous frame, so slow phones stay in sync.
- **Changing pattern:** a copy of the last frame fades out on top of the new pattern, so only one is ever drawn.
- **Stepping:** the left and right arrow keys go through the looks within a pattern, if it has a `step` function (so far blocks and moons). The master chooses the next look, and all screens fade to it.
- **Settings:** any screen can change them, for all screens. The server saves them in `server/state.json` (not in git), with the drawing, the groups and the positions of the screens.

Where things are, in `web/src/scripts/` unless noted:

- `app/canvas.ts`: connection, clock, state, and playing the patterns.
- `app/speed.ts`: measures how fast the device is, once per page load, for choosing the master.
- `app/patterns/`: one file per pattern. `app/catalog.ts` lists them, for the menu and shuffle.
- `app/settings.ts`: all settings. The server imports it too, so it can't use the browser.
- `app/colorModes.ts`: own colour and daylight. `color.ts`: `palette()`, the colours that patterns draw with. A hue is a position on a wheel with visually equal steps, not an HSL hue, so always draw with `palette()` or `toCss()`.
- `perception.ts`: the maths behind that, in OKLCH. Not with CSS `oklch()`, which old phones may not support.
- `app/drift.ts`: slow random drifts and a grid they can skew, shared by arms and moons.
- `app/surface.ts`: for patterns that draw with plain canvas functions, which is faster with many shapes.
- `app/menu/`: the menu's behaviour. Its markup and styles are in `web/src/components/menu/`. A tap opens the menu on the right, almost the full width of a phone but not the full height; a swipe in any direction closes it. The playback buttons are always at the top, with a dropdown of the patterns below them (only in the Config tab). There are three tabs: Config (colour, size, brightness, drawings), Patterns (the gallery and shuffle) and Settings (screens, this device, sleep, adding a phone). Rearranging the screens has its own full-screen view. The interface is always grey, light or dark like the device's theme (colours in `Menu.astro`). Only the preview pictures, the colour slider and the groups of screens show colour. Each group has its own.
- `server/app.ts`: the server's side, with the master and shuffle.

To add a pattern: write its file, add it to `catalog.ts`, and put a small greyscale preview in `web/public/previews/<name>`, like the others. Without a preview the menu shows a gradient.

## Commands

- `bun install`
- `bun run dev`: runs both. Phones open `http://<computer's local IP>:4321`.
- `bun run pi`: only on the Pi. Runs both, pulls new commits every minute (`scripts/pull.sh`), and runs `scripts/forwarder.ts` in front of the two servers.
- `bun run forward` and `bun run forward:stop`: on the laptop. Makes the Pi show the laptop's dev servers on the phones, or its own again.
- `bun run format`: formats the code with Prettier, the same way Zed does on save. Always run it after editing code.
