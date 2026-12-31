// Runs on the Pi, in front of the web and socket servers. Phones always connect to the Pi, and this passes
// their traffic on to either the Pi's own servers or a laptop's, so work in progress shows on the phones.
//
// From the laptop: `bun run forward` and `bun run forward:stop`.

import { createServer as createHttpServer } from "node:http";
import { connect, createServer, type Socket } from "node:net";

const home = "127.0.0.1"; // the Pi itself
const connectTimeout = 5000;
const giveUpAfter = 30_000; // go back to the Pi when the laptop can't be reached for this long

let target = home;
let failingSince: number | null = null;
const phones = new Set<Socket>();

function switchTo(address: string) {
	target = address;
	failingSince = null;
	console.log(`forwarder: showing ${target === home ? "the Pi" : target}`);
	// The phones reconnect by themselves, to the new target.
	for (const phone of phones) phone.destroy();
}

function connectFailed(address: string) {
	if (address === home || address !== target) return;
	failingSince ??= Date.now();
	if (Date.now() - failingSince > giveUpAfter) switchTo(home);
}

function forward(port: number, homePort: number) {
	createServer((phone) => {
		const address = target;
		const server = connect(address === home ? homePort : port, address);
		phones.add(phone);

		let connected = false;
		const timeout = setTimeout(() => {
			connectFailed(address);
			server.destroy();
			phone.destroy();
		}, connectTimeout);
		server.on("connect", () => {
			connected = true;
			clearTimeout(timeout);
			if (address === target) failingSince = null;
		});
		server.on("error", () => {
			if (!connected) connectFailed(address);
		});
		phone.on("error", () => {}); // `close` always follows

		server.on("close", () => {
			clearTimeout(timeout);
			phone.destroy();
		});
		phone.on("close", () => {
			clearTimeout(timeout);
			phones.delete(phone);
			server.destroy();
		});
		phone.pipe(server).pipe(phone);
	}).listen(port);
}

forward(4321, Number(process.env.WEB_PORT)); // web
forward(3000, Number(process.env.SOCKET_PORT)); // socket

createHttpServer((request, response) => {
	const caller = request.socket.remoteAddress;
	if (request.method === "POST" && request.url === "/forward" && caller) {
		// Called from the Pi itself, it would forward to itself forever.
		switchTo(caller === request.socket.localAddress ? home : caller);
	} else if (request.method === "POST" && request.url === "/stop") {
		switchTo(home);
	} else {
		response.statusCode = 404;
		response.end("POST /forward or /stop\n");
		return;
	}
	response.end(`phones now show ${target === home ? "the Pi" : target}\n`);
}).listen(4000, "0.0.0.0"); // IPv4 only, so the caller's address is one we can connect to
