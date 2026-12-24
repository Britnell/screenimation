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
- Every phone runs the same scene code. The server only shares small state (screen sizes, positions), never images.
- Screens register their size in the `/paper` namespace. The server makes the largest one the master, and picks again whenever a screen joins, leaves or resizes.
- Only the master makes random choices. It sends them when they happen (the next colour curtain: colours, wave shape, timing), not every frame. The server keeps the latest version for new screens and the next master.
- Every screen works out what to draw from those choices and the server's time, not from the previous frame, so slow phones don't drift.
- Current scene: a test pattern where a new colour falls like a curtain with a wavy edge. Its shape is in fractions of the screen, so every phone shows the whole curtain. Tapping any screen opens a hue slider, and the master picks variations of that hue.
- Not built yet: cutouts using each screen's position, and the layout UI (openable from any screen).

## Commands

- `pnpm install`
- `pnpm dev`: runs both. Phones open `http://<computer's local IP>:4321`.
