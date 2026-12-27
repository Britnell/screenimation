# Screenimation

Coordinated animations across multiple old phones. Each phone opens a local web page and shows colours or simple animations, kept in sync in real time so screens can react to each other (e.g. an object moving from one screen to the next).

Still exploring ideas: keep things simple and easy to iterate on.

## Stack

pnpm workspace, TypeScript, runs only on the local network.

- `server/`: Socket.IO server (port 3000), coordinates the phones. Node runs the TypeScript directly, no build step.
- `web/`: Astro app (port 4321), one page per animation, drawn with Canvas 2D (Paper.js).

## Shared canvas (`/paper`)

The current focus. All phones together act as windows onto one big picture, and each phone draws only the part it covers. Start at `web/src/pages/paper.astro`. Shared code is in `web/src/scripts/paper/canvas.ts`, and each pattern is a file in `patterns/` next to it.

- **Coordinates:** all screens share one coordinate system, in CSS pixels with y down. Each screen has a position in it, set by dragging the screens in the layout (tap any screen to open it). A phone shifts its drawing by its own position, so a shape can move from one screen to the next.
- **Sync:** every phone runs the same animation code. The server picks one screen as the master, which makes the random choices (e.g. where a ripple starts, and when). The server passes those on to all screens, never images or frames.
- **Timing:** each phone works out what to draw from those choices and the server's clock, not from its previous frame, so slow phones stay in sync.
- **Not built yet:** correcting for screens with different pixel densities.

## Commands

- `pnpm install`
- `pnpm dev`: runs both. Phones open `http://<computer's local IP>:4321`.
- `pnpm format`: formats the code with Prettier, the same way Zed does on save. Always run it after editing code.
