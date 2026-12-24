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

type Size = { width: number; height: number };
// Position on the shared canvas and size, both in CSS pixels for now.
type Screen = Size & { x: number; y: number };

const paper = io.of("/paper");
const screens = new Map<string, Screen>();
// The master chooses each colour curtain. The server only keeps the latest version,
// for screens that join later and for the next master.
let curtain: unknown = null;
// The hue that all curtain colours are variations of. Any screen can change it.
let hue = 0;
let master: string | undefined;

// The largest screen is the master, because it's probably the fastest device.
function updateMaster() {
  const area = (id: string) => screens.get(id)!.width * screens.get(id)!.height;
  if (!master || !screens.has(master)) master = undefined;
  for (const id of screens.keys()) {
    if (!master || area(id) > area(master)) master = id;
  }
  if (!master) curtain = null;
  paper.emit("state", { master, curtain, hue });
  console.log("paper master", master, "screens", Object.fromEntries(screens));
}

paper.on("connection", (socket) => {
  // Screens use this to work out how far their clock is from the server's.
  socket.on("time", (reply: (time: number) => void) => reply(Date.now()));

  // Sent on joining and again whenever the screen size changes.
  socket.on("register", ({ width, height }: Size) => {
    const { x, y } = screens.get(socket.id) ?? { x: 0, y: 0 };
    screens.set(socket.id, { x, y, width, height });
    updateMaster();
  });

  socket.on("curtain", (value: unknown) => {
    // A screen may still send this just after losing the master role.
    if (socket.id !== master) return;
    curtain = value;
    socket.broadcast.emit("curtain", curtain);
  });

  socket.on("hue", (value: number) => {
    hue = value;
    paper.emit("hue", hue);
  });

  function leave() {
    if (screens.delete(socket.id)) updateMaster();
  }
  socket.on("leave", leave);
  socket.on("disconnect", leave);
});

console.log(`Socket.IO server listening on port ${port}`);
