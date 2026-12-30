# Spec

What this project is for and how it should feel. How the code works is in `AGENTS.md`.

## Purpose

- Old phones that are lying around become mood lighting, like an RGB LED strip but with screens. A laptop can join too.
- The phones can be next to each other or spread around the room.
- It's a hobby project, made for fun, for nice effects and for learning generative techniques. Open-ended: surprises are welcome.

## Animations

- **Ambient:** slow and consistent. Something to stare at while music is playing, never fast or hectic.
- **Always moving:** something is always happening, without long pauses.
- **Steady light:** they light the room, so the overall brightness stays about the same. Never nearly black one moment and white the next.
- **One main colour:** mostly the central hue, with variations in brightness and slightly in hue.
- **Groups:** screens can be grouped, and a group acts as one screen: one picture is split over it. Every group, and every screen on its own, shows the same picture around its own middle. So far only maze, marbling, lava, moons, bauhaus, hilbert and blocks do this. The others should follow, and until then they are one of these:
  - _Each screen:_ every screen shows its own, around its own middle. Most patterns need a visual centre, so this is fine.
  - _Across screens:_ one big picture in a shared space, where things move from one screen to the next. These are the hardest to come up with and the most special.
- **Favourites:** wavefunction, maze and arms. Gates is good too. The rest were first demos: keep them, but don't spend much time on them.
- Drawing a small reference image and seeing a world grow out of it (wavefunction) is the favourite feature of all.
- Borrowing ideas from elsewhere is fine if they're made our own and done well. A few great ones beat many average ones.

## Colour

- Patterns use a fixed set of colours: the central hue, a lighter and a darker one, and sparingly an even lighter and an even darker one. Not random shades.
- An accent with a slightly different hue keeps it from being monochrome.
- **Own colour:** choose any hue.
- **Daylight:** follows the time of day, like the other lights in the room: blue in the morning, then cool white, neutral white, warm white, orange, and red and really dark in the evening.
- Daylight is an option, not the default behaviour.

## Control

- Democratic: any device can control everything. Walk past a phone, tap it and change something for all of them.
- The master only makes the random choices. It has no special role for the user.
- Shuffle moves seamlessly from one animation to the next.
- Full screen and stay awake are in the menu of the animation page, as they belong to one device.

## Devices

- Mostly Android phones from about six years ago. No need to support anything ancient, but animations have to be light enough for them.
- Local network only.
