import { Server } from "socket.io";

const port = 3000;

// Local network only: phones load the web app from another port, so allow any origin.
const io = new Server(port, { cors: { origin: "*" } });

io.on("connection", (socket) => {
  console.log("connected", socket.id);
  socket.emit("message", "Welcome!");
  socket.on("message", (text) => io.emit("message", String(text).toUpperCase()));
  socket.on("disconnect", () => console.log("disconnected", socket.id));
});

console.log(`Socket.IO server listening on port ${port}`);
