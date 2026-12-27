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
// Which animation is showing. Any screen can change it.
let pattern = "curtain";
// The master makes the random choices for each curtain or ripple. The server only keeps
// the latest ones, for screens that join later and for the next master.
let scene: unknown = null;
// The hue that all colours are variations of. Any screen can change it.
let hue = 0;
// Between arms in the arms animation, in CSS pixels. Any screen can change it.
let gridSize = 300;
// Of the pixels in the wave animation, in CSS pixels. Any screen can change it.
let pixelSize = 40;
// The drawing for the wave animation. Until someone chooses or edits one, screens use the default one.
let drawing: unknown = null;
let master: string | undefined;
// Screens that were master but sent nothing, like a frozen phone or an outdated page.
const stalled = new Set<string>();
let masterTimer: NodeJS.Timeout | undefined;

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
  // If nobody else is left, give them all another chance.
  if ([...screens.keys()].every((id) => stalled.has(id))) stalled.clear();
  if (!master || !screens.has(master) || stalled.has(master)) master = undefined;
  for (const id of screens.keys()) {
    if (stalled.has(id)) continue;
    if (!master || area(id) > area(master)) master = id;
  }
  if (!master) scene = null;
  paper.emit("state", { master, pattern, scene, hue, gridSize, pixelSize, drawing });
  sendLayout();
  watchMaster();
  console.log("paper master", master, "screens", Object.fromEntries(screens));
}

// Without a scene every screen stays black, so another screen takes over if the master
// doesn't send one. Later scenes can be far apart, as ripples wait for others to leave.
function watchMaster() {
  clearTimeout(masterTimer);
  if (!master) return;
  masterTimer = setTimeout(
    () => {
      stalled.add(master!);
      updateMaster();
    },
    scene ? 60_000 : 3_000,
  );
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

  socket.on("scene", (value: { pattern: string }) => {
    // A screen may still send this just after losing the master role or a pattern change.
    if (socket.id !== master || value.pattern !== pattern) return;
    scene = value;
    watchMaster();
    socket.broadcast.emit("scene", scene);
  });

  // The master starts the new pattern as soon as it hears about it.
  socket.on("pattern", (value: string) => {
    pattern = value;
    scene = null;
    paper.emit("pattern", pattern);
    watchMaster();
  });

  socket.on("hue", (value: number) => {
    hue = value;
    paper.emit("hue", hue);
  });

  socket.on("gridSize", (value: number) => {
    gridSize = value;
    paper.emit("gridSize", gridSize);
  });

  // The screen that sends this also starts the pattern again.
  socket.on("pixelSize", (value: number) => {
    pixelSize = value;
    paper.emit("pixelSize", pixelSize);
  });

  // The screen that sends this also starts the pattern again.
  socket.on("drawing", (value: unknown) => {
    drawing = value;
    paper.emit("drawing", drawing);
  });

  function leave() {
    const screen = screens.get(socket.id);
    if (!screen) return;
    savedPositions.set(tab, { x: screen.x, y: screen.y });
    screens.delete(socket.id);
    stalled.delete(socket.id);
    updateMaster();
  }
  socket.on("leave", leave);
  socket.on("disconnect", leave);
});

console.log(`Socket.IO server listening on port ${port}`);
