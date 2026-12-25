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
type Position = { x: number; y: number };
// Top left corner and size on the shared canvas, both in CSS pixels for now. Y goes down.
type Screen = Size & Position;

const paper = io.of("/paper");
const screens = new Map<string, Screen>();
// Where each browser tab was last placed, so reloading or locking a phone keeps its place.
const savedPositions = new Map<string, Position>();
// The point that radial animations are drawn around, separate from the origin.
// In the middle of all screens until someone moves it.
let center: Position | null = null;
// The master chooses each colour curtain. The server only keeps the latest version,
// for screens that join later and for the next master.
let curtain: unknown = null;
// The hue that all curtain colours are variations of. Any screen can change it.
let hue = 0;
let master: string | undefined;

// The box around all screens. Its top left corner is the origin of the shared canvas.
function getBounds(): Screen {
  if (!screens.size) return { x: 0, y: 0, width: 0, height: 0 };
  const all = [...screens.values()];
  const x = Math.min(...all.map((s) => s.x));
  const y = Math.min(...all.map((s) => s.y));
  const right = Math.max(...all.map((s) => s.x + s.width));
  const bottom = Math.max(...all.map((s) => s.y + s.height));
  return { x, y, width: right - x, height: bottom - y };
}

// New screens go to the right of all the others.
function nextPosition(): Position {
  const bounds = getBounds();
  const gap = screens.size ? 40 : 0;
  return { x: bounds.x + bounds.width + gap, y: bounds.y };
}

// Positions stay as the user arranged them. Each screen subtracts the corner of the bounds
// to get its own offset, so moving one screen never rewrites the others.
function sendLayout() {
  const list = [...screens].map(([id, screen]) => ({ id, ...screen }));
  const bounds = getBounds();
  const middle = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  paper.emit("layout", { screens: list, bounds, center: center ?? middle });
}

// The largest screen is the master, because it's probably the fastest device.
function updateMaster() {
  const area = (id: string) => screens.get(id)!.width * screens.get(id)!.height;
  if (!master || !screens.has(master)) master = undefined;
  for (const id of screens.keys()) {
    if (!master || area(id) > area(master)) master = id;
  }
  if (!master) curtain = null;
  paper.emit("state", { master, curtain, hue });
  sendLayout();
  console.log("paper master", master, "screens", Object.fromEntries(screens));
}

paper.on("connection", (socket) => {
  // Screens use this to work out how far their clock is from the server's.
  socket.on("time", (reply: (time: number) => void) => reply(Date.now()));

  let tab = ""; // stays the same when the page reloads, unlike the socket id

  // Sent on joining and again whenever the screen size changes.
  socket.on("register", ({ width, height, tab: value }: Size & { tab: string }) => {
    tab = value;
    const { x, y } = screens.get(socket.id) ?? savedPositions.get(tab) ?? nextPosition();
    screens.set(socket.id, { x, y, width, height });
    updateMaster();
  });

  // Any screen can move any other one, or the centre point.
  socket.on("move", ({ id, x, y }: Position & { id: string }) => {
    const screen = screens.get(id);
    if (id === "center") center = { x, y };
    else if (screen) screens.set(id, { ...screen, x, y });
    else return;
    sendLayout();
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
    const screen = screens.get(socket.id);
    if (!screen) return;
    savedPositions.set(tab, { x: screen.x, y: screen.y });
    screens.delete(socket.id);
    updateMaster();
  }
  socket.on("leave", leave);
  socket.on("disconnect", leave);
});

console.log(`Socket.IO server listening on port ${port}`);
