# Screenimation

Coordinated animations across multiple old phones. Each phone opens a local web page and shows colours or simple animations, kept in sync in real time so screens can react to each other (e.g. an object moving from one screen to the next).

Still exploring ideas: keep things simple and easy to iterate on.

## Stack

pnpm workspace, TypeScript, runs only on the local network.

- `server/`: Socket.IO server (port 3000), coordinates the phones. Node runs the TypeScript directly, no build step.
- `web/`: Astro app (port 4321), one page per animation, probably drawn with Canvas 2D.

## Commands

- `pnpm install`
- `pnpm dev`: runs both. Phones open `http://<computer's local IP>:4321`.
