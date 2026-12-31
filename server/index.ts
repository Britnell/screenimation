import { Server } from "socket.io";
import { startApp } from "./app.ts";
import { createStore } from "./store.ts";

const port = Number(process.env.SOCKET_PORT ?? 3000); // different on the Pi, behind the forwarder

// Local network only: phones load the web app from another port, so allow any origin.
const io = new Server(port, { cors: { origin: "*" } });

io.on("connection", (socket) => {
  console.log("connected", socket.id);
  socket.emit("message", "Welcome!");
  socket.on("message", (text) => io.emit("message", String(text).toUpperCase()));
  socket.on("disconnect", () => console.log("disconnected", socket.id));
});

// Each animation gets its own namespace, so its events and state stay separate.
const color = io.of("/color");
let currentColor = "#000000";

color.on("connection", (socket) => {
  socket.emit("color", currentColor);
  socket.on("color", (value: string) => {
    currentColor = value;
    // Everyone except the sender, which has already changed its own colour.
    socket.broadcast.emit("color", value);
  });
});

// Kept between restarts, so the phones carry on where they were.
const store = createStore(new URL("state.json", import.meta.url));
startApp(io.of("/app"), store.load(), store.save);

console.log(`Socket.IO server listening on port ${port}`);
