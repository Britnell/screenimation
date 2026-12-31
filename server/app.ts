// The shared canvas: keeps track of the screens, picks the master and passes on what it chooses. It never opens a port
// or a file itself, so it can also run with simulated screens.
import type { Namespace } from "socket.io";
import { colorModes, defaultSettings, type Settings } from "../web/src/scripts/app/settings.ts";

type Size = { width: number; height: number };
type Position = { x: number; y: number };
// The group is the name of one that exists. Without one, a screen is on its own.
type Placed = Position & { group?: string };
// Top left corner and size on the shared canvas. Y goes down. The scale is how many of the screen's own CSS pixels go
// into one of the shared canvas, so everything looks equally large on every screen. The size already includes it.
type Screen = Size & Placed & { scale: number };

const maxSilence = 120_000; // ms
const maxSavedPositions = 100; // every new tab adds one
const maxHistory = 100; // patterns
const groupNames = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
const scaleRange = { min: 0.5, max: 2 };
const minLead = 1.2; // how much faster a screen has to be to take over, as measurements vary

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isPosition = (value: unknown): value is Position =>
  isObject(value) && Number.isFinite(value.x) && Number.isFinite(value.y);
const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

function isValid(key: string, value: unknown) {
  if (!Object.hasOwn(defaultSettings, key)) return false;
  if (key === "colorMode") return colorModes.some((mode) => mode === value);
  if (key === "shuffleSkip") return isStrings(value);
  if (key === "sleepAt" && value === null) return true;
  const expected = key === "sleepAt" ? "number" : typeof defaultSettings[key as keyof Settings];
  return typeof value === expected && (expected !== "number" || Number.isFinite(value));
}

const validScale = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) ? Math.min(Math.max(value, scaleRange.min), scaleRange.max) : 1;

// Leaves out anything that isn't a setting, for example from an outdated page or file.
const validSettings = (value: unknown): Partial<Settings> =>
  isObject(value) ? Object.fromEntries(Object.entries(value).filter(([key, item]) => isValid(key, item))) : {};

// Loaded is what was last passed to save, or null.
export function startApp(app: Namespace, loaded: unknown, save: (state: unknown) => void) {
  const saved = isObject(loaded) ? loaded : {};
  let settings: Settings = { ...defaultSettings, ...validSettings(saved.settings) };

  const screens = new Map<string, Screen>();
  const tabs = new Map<string, string>(); // of each screen. Stays the same when the page reloads, unlike the socket id
  // Screens in a group show one picture together. A new group has no screens yet.
  const groups = new Set<string>(
    isStrings(saved.groups) ? saved.groups.filter((name) => groupNames.includes(name)) : [],
  );
  // Where each browser tab was last placed and its group, so reloading or locking a phone keeps them. Oldest first.
  const savedPositions = new Map<string, Placed>(
    Object.entries(isObject(saved.positions) ? saved.positions : {}).filter((entry): entry is [string, Placed] =>
      isPosition(entry[1]),
    ),
  );
  for (const placed of savedPositions.values()) if (!groups.has(placed.group!)) delete placed.group;
  // The names of all patterns, in the order of the menu. Only the screens know them, so they send them.
  let patterns: string[] = [];
  // Which animation is showing. Any screen can change it. Until someone does, it's the first one.
  let pattern = typeof saved.pattern === "string" ? saved.pattern : "";
  // Goes up every time a pattern starts, also when the same one starts again. Screens fade from one run to the next.
  // Starts with the time, so it's also different after a restart of the server.
  let run = Date.now();
  // The master makes the random choices for each curtain or ripple. The server only keeps
  // the latest ones, for screens that join later and for the next master.
  let scene: unknown = null;
  let sceneTime = 0; // when it came in
  // The drawing for the wavefunction animation. Until someone chooses or edits one, screens use the default one.
  let drawing: unknown = isObject(saved.drawing) && Array.isArray(saved.drawing.shades) ? saved.drawing : null;

  const speeds = new Map<string, number>(); // of each screen, measured by itself. 0 until it has
  let master: string | undefined;
  // Screens that were master but sent nothing, like a frozen phone or an outdated page.
  const stalled = new Set<string>();
  let masterTimer: NodeJS.Timeout | undefined;

  // Screens that want every screen to show its number, because they're rearranging them, or a grid, because they're
  // adjusting their scales.
  const wanted = { identify: new Set<string>(), calibrate: new Set<string>() };

  let shuffleTimer: NodeJS.Timeout | undefined;
  const shown = new Set<string>(); // by shuffle or by hand, since all patterns have had their turn

  const history: string[] = []; // what was shown before the current one, for the previous button. Latest last

  const saveState = () =>
    save({ settings, pattern, drawing, groups: [...groups], positions: Object.fromEntries(savedPositions) });

  // The box around all screens. Its top left corner is the origin of the shared canvas.
  function getBounds(): Size & Position {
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

  function place(id: string, screen: Screen) {
    screens.set(id, screen);
    const tab = tabs.get(id)!;
    savedPositions.delete(tab); // or it would keep its old place in the order
    savedPositions.set(tab, { x: screen.x, y: screen.y, group: screen.group });
    if (savedPositions.size > maxSavedPositions) savedPositions.delete(savedPositions.keys().next().value!);
    saveState();
  }

  // Positions stay as the user arranged them. Each screen subtracts the corner of the bounds
  // to get its own offset, so moving one screen never rewrites the others.
  function sendLayout() {
    const list = [...screens].map(([id, screen]) => ({ id, ...screen }));
    app.emit("layout", { screens: list, bounds: getBounds(), groups: [...groups] });
  }

  // The fastest screen is the master, because some patterns take a lot of calculation.
  function updateMaster() {
    // If nobody else is left, give them all another chance.
    if ([...screens.keys()].every((id) => stalled.has(id))) stalled.clear();
    if (!master || !screens.has(master) || stalled.has(master)) master = undefined;
    const speed = (id: string) => speeds.get(id) ?? 0;
    const [fastest] = [...screens.keys()].filter((id) => !stalled.has(id)).sort((a, b) => speed(b) - speed(a));
    if (!master || speed(fastest) > speed(master) * minLead) master = fastest;
    // Masters send something at least every 20 seconds, so after a longer silence this computer has been asleep.
    if (scene && (!master || Date.now() - sceneTime > maxSilence)) startRun();
    // For daylight, how many minutes the server's time zone is ahead of UTC.
    const utcOffset = -new Date().getTimezoneOffset();
    app.emit("state", { master, pattern, run, scene, settings, drawing, utcOffset });
    sendLayout();
    watchMaster();
  }

  // Without a scene nothing new appears, so another screen takes over if the master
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

  function startRun() {
    run++;
    scene = null;
  }

  // The master starts the new pattern as soon as it hears about it.
  function show(name: string, remember = true) {
    if (remember && pattern && name !== pattern) history.push(pattern);
    if (history.length > maxHistory) history.shift();
    pattern = name;
    startRun();
    shown.add(name);
    app.emit("pattern", pattern, run);
    watchMaster();
    restartShuffle();
    saveState();
  }

  // Every pattern gets its full time, counted from when it was chosen or shuffle was set.
  function restartShuffle() {
    clearTimeout(shuffleTimer);
    if (!settings.shuffle) return;
    const minutes = Math.min(Math.max(settings.shuffleMinutes, 0.1), 24 * 60); // timers can't run for weeks
    shuffleTimer = setTimeout(shuffle, minutes * 60_000);
  }

  // In random order, without repeats until all of them have been shown.
  function shuffle() {
    const others = patterns.filter((name) => name !== pattern && !settings.shuffleSkip.includes(name));
    let options = others.filter((name) => !shown.has(name));
    if (!options.length) {
      shown.clear();
      options = others;
    }
    if (options.length) show(options[Math.floor(Math.random() * options.length)]);
    else restartShuffle(); // nothing to move on to, but that can change
  }

  // Back to what was playing before, also if shuffle chose that. If there's nothing left, to the one above it in the menu.
  function showPrevious() {
    if (!patterns.length) return;
    let name = history.pop();
    while (name && !patterns.includes(name)) name = history.pop();
    show(name ?? patterns.at(patterns.indexOf(pattern) - 1)!, false);
  }

  // Whoever chooses something wants to see it.
  function wakeUp() {
    if (settings.sleepAt !== null && Date.now() >= settings.sleepAt) changeSettings({ sleepAt: null });
  }

  function changeSettings(value: unknown) {
    const { sleepSince, ...changes } = validSettings(value);
    const startsShuffle = changes.shuffle && !settings.shuffle;
    settings = { ...settings, ...changes };
    if ("sleepAt" in changes) settings.sleepSince = Date.now();
    if ("shuffle" in changes || "shuffleMinutes" in changes) restartShuffle();
    app.emit("settings", settings);
    saveState();
    // Switching shuffle on also moves on to a random pattern right away.
    if (startsShuffle) {
      wakeUp();
      shuffle();
    }
  }

  function setWanted(what: keyof typeof wanted, id: string, on: boolean) {
    if (on) wanted[what].add(id);
    else if (!wanted[what].delete(id)) return;
    app.emit(what, wanted[what].size > 0);
  }

  if (pattern) shown.add(pattern);
  restartShuffle();

  app.on("connection", (socket) => {
    // Screens use this to work out how far their clock is from the server's.
    socket.on("time", (reply: (time: number) => void) => reply(Date.now()));

    // Sent on joining and again whenever the screen size changes or the speed is known.
    socket.on(
      "register",
      ({
        width,
        height,
        tab,
        scale: savedScale,
        speed,
        patterns: names,
      }: Size & { tab: string; scale?: unknown; speed?: unknown; patterns?: unknown }) => {
        speeds.set(socket.id, typeof speed === "number" && Number.isFinite(speed) ? speed : 0);
        if (isStrings(names)) patterns = names;
        // A saved pattern may no longer exist. If there's a scene, then the master does know it.
        if (!scene && patterns.length && !patterns.includes(pattern)) show(patterns[0]);
        // After a lost connection, the old one can seem alive for a while. It can't be the master.
        for (const [id, other] of tabs) if (other === tab && id !== socket.id) stalled.add(id);
        tabs.set(socket.id, tab);
        const placed: Placed = screens.get(socket.id) ?? savedPositions.get(tab) ?? nextPosition();
        // Every device keeps its own scale. While it's connected, the one here can be newer.
        const scale = screens.get(socket.id)?.scale ?? validScale(savedScale);
        place(socket.id, {
          x: placed.x,
          y: placed.y,
          group: placed.group,
          width: width / scale,
          height: height / scale,
          scale,
        });
        updateMaster();
        socket.emit("identify", wanted.identify.size > 0);
        socket.emit("calibrate", wanted.calibrate.size > 0);
      },
    );

    socket.on("identify", (on: unknown) => setWanted("identify", socket.id, on === true));
    socket.on("calibrate", (on: unknown) => setWanted("calibrate", socket.id, on === true));

    // Any screen can move any other one.
    socket.on("move", ({ id, x, y }: Position & { id: string }) => {
      const screen = screens.get(id);
      if (!screen) return;
      place(id, { ...screen, x, y });
      sendLayout();
    });

    // Makes everything on a screen one percent larger or smaller. Its middle stays where it is.
    socket.on("scale", ({ id, direction }: { id: string; direction: unknown }) => {
      const screen = screens.get(id);
      if (!screen || (direction !== 1 && direction !== -1)) return;
      const scale = validScale(Math.round(screen.scale * 100 + direction) / 100);
      const width = (screen.width * screen.scale) / scale;
      const height = (screen.height * screen.scale) / scale;
      const x = screen.x + (screen.width - width) / 2;
      const y = screen.y + (screen.height - height) / 2;
      place(id, { ...screen, x, y, width, height, scale });
      sendLayout();
    });

    // Replies with the name of the new group, after every screen knows about it.
    socket.on("addGroup", (reply: (name: string) => void) => {
      const name = groupNames.find((name) => !groups.has(name));
      if (!name) return;
      groups.add(name);
      saveState();
      sendLayout();
      reply(name);
    });

    // Its screens are on their own again, also those that aren't here now.
    socket.on("removeGroup", (name: string) => {
      if (!groups.delete(name)) return;
      for (const placed of [...screens.values(), ...savedPositions.values()]) {
        if (placed.group === name) delete placed.group;
      }
      saveState();
      sendLayout();
    });

    // Moves a screen to a group, or out of its group if that's null.
    socket.on("setGroup", ({ id, group }: { id: string; group: string | null }) => {
      const screen = screens.get(id);
      if (!screen || (group !== null && !groups.has(group))) return;
      place(id, { ...screen, group: group ?? undefined });
      sendLayout();
    });

    socket.on("scene", (value: unknown, sceneRun: number) => {
      // A screen may still send this just after losing the master role or a pattern change.
      if (socket.id !== master || sceneRun !== run) return;
      scene = value;
      sceneTime = Date.now();
      watchMaster();
      socket.broadcast.emit("scene", scene, run);
    });

    // Choosing the current pattern again starts it again.
    socket.on("pattern", (value: unknown) => {
      if (typeof value !== "string" || !value) return; // empty if the page was still loading
      wakeUp();
      show(value);
    });

    socket.on("previous", () => {
      wakeUp();
      showPrevious();
    });

    // The master makes the choices, so only that one has to know.
    socket.on("step", (direction: unknown) => {
      if (direction !== 1 && direction !== -1) return;
      wakeUp();
      if (master) app.to(master).emit("step", direction);
    });

    // Some of the settings, for all screens. The reply tells the sender that it has arrived.
    socket.on("settings", (value: unknown, reply?: () => void) => {
      changeSettings(value);
      reply?.();
    });

    // The screen that sends this also starts the pattern again.
    socket.on("drawing", (value: unknown) => {
      drawing = value;
      app.emit("drawing", drawing);
      saveState();
    });

    function leave() {
      setWanted("identify", socket.id, false);
      setWanted("calibrate", socket.id, false);
      if (!screens.delete(socket.id)) return;
      tabs.delete(socket.id);
      speeds.delete(socket.id);
      stalled.delete(socket.id);
      updateMaster();
    }
    socket.on("leave", leave);
    socket.on("disconnect", leave);
  });
}
