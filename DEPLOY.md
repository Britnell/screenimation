# Deploy

Plan for putting Screenimation online, so it no longer needs a computer at home. Nothing here is built yet.

## Goal

Anyone can open the website, start a room and add their other devices with a link or QR code. No accounts, nothing to install.

## Hosting

One Cloudflare Worker does everything, with one domain and one deploy:

- `/`, `/app`, images and scripts: the built Astro site (`web/dist`), served as static files.
- `/room/<code>`: a WebSocket, passed on to the Durable Object of that room.

A Durable Object is a small server with its own memory and storage. There is one per room, created the first time its code is used.

Decided against:

- **WebRTC:** still needs a server to connect the devices, and one phone would have to do the server's job. The lag it saves hardly matters: phones only receive the master's choices and draw from a shared clock.
- **Socket.IO:** its server doesn't run on Workers as it is, and we use little of it.
- **Netlify:** can't keep WebSockets open.
- **Two Workers:** only useful for deploying the site and the rooms separately.

## Rooms

- The code is in the address: `/app?room=<code>`. The same code always leads to the same room.
- Rooms share nothing. Each has its own screens, master, settings, drawing, positions and shuffle.
- Rooms are separate per link, not per user: anyone with the link can join and control everything, as `SPEC.md` wants.
- Codes are long and random, so they can't be guessed. Make them with `crypto.getRandomValues`, as `crypto.randomUUID` doesn't work over plain HTTP in development.
- Links keep working, so phones can reload and people can bookmark their room.
- Opening `/app` without a code goes to the last room of that device, or else creates one. Either way, the code is put in the address.
- The menu shows the link and its QR code. The start page has a button to start.

## Changes

### Server

- `server/app.ts` keeps its logic: master, layout, shuffle, history. Only how it sends and receives changes.
- A Durable Object class replaces `index.ts`. It runs `startApp()` once for its room.
- The room's storage replaces `store.ts` and `state.json`. Keep the short delay before saving, as dragging a slider changes things many times per second.
- Messages are JSON: `{ name, data }`. Two need a reply, so they also get an id: `time` and `settings`.
- Use normal WebSockets, not hibernating ones, so the room stays in memory while phones are connected.
- Timers are lost if Cloudflare restarts a room. The phones reconnect and the timers start again, so shuffle may be late once.

### Web

- `canvas.ts` connects to `/room/<code>` on its own address, with `wss` on HTTPS. `partysocket` reconnects when the connection drops.
- Socket.IO gives each connection an id (`socket.id`), which is used to find the own screen in the layout. The server has to send it now.
- Daylight uses the server's time zone, which is UTC on Cloudflare. The phones send theirs when they join, and the room uses the master's.
- `AddPhone.astro` makes its QR code on the computer, from its local IP. Online, it has to be made in the browser, from the address of the room. In development it still needs the local IP, as `localhost` doesn't work on a phone.
- `/color` and `/socket` use Socket.IO and are only old tests, so remove them.
- `pnpm build` leaves in syntax that needs Chrome 85 (`??=`), despite the es2019 target. Fix it, or check that all phones are new enough. `pnpm dev` doesn't have this problem.

HTTPS also lets phones use the real wake lock to stay awake, instead of a hidden video.

## Development

`pnpm dev` still runs both, and phones still open `http://<computer's local IP>:4321`:

- Astro on port 4321. It forwards `/room` to port 3000, so the page uses the same address as online.
- `wrangler dev` on port 3000, which runs the Worker and its rooms locally. No Cloudflare account needed.

## Deploying

`pnpm run deploy` (not `pnpm deploy`, which is a command of pnpm itself) builds the site and runs `wrangler deploy`. It needs a Cloudflare account and `wrangler login` once. The site gets a `workers.dev` address, and can get its own domain later.

A phone that stays open keeps running the old page until it reloads, so the server has to cope with outdated pages for a while.

## Limits

Strangers can connect, so before sharing the site:

- Limit the size of messages, the number of screens per room and how often they can send.
- Check the drawing properly. Now it's passed on almost unchecked.
- Delete rooms that haven't been used for a few months.

Cost: static files are free. Rooms count towards the limits for requests and for the time they're in memory, and an always-on room is in memory all day. Check the current limits of the free plan before leaving one on.

## Steps

1. Replace Socket.IO with the Worker and rooms, working in `pnpm dev`.
2. Creating a room, remembering the last one, and the QR code.
3. Deploy, then test on the real phones: lag, sync between neighbouring screens, reconnecting after locking a phone, and leaving it on overnight.
4. Limits and cleaning up old rooms, before anyone else gets the link.
5. Update `AGENTS.md`, `SPEC.md` (it says local network only) and `README.md`.
