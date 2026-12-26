# Underkarst

A first-person 3D caving game in realistic limestone caves. Every name grows a different cave, formed the way real ones are: rock beds and joints steer the passages, the water table drops over time, and streams cut down through six levels to a river. Some are modelled on real systems such as the deep caves of Abkhazia, and some hold an abandoned mine.

Survey passages, photograph formations, rig ropes, use the grapple and climbing picks, mark your way with spray paint, and get back to camp to cash in. The map starts black and fills in as you explore.

Part of **Cadieux Creations**. Install and update it from the launcher ([zacadieux/Game-Launcher](https://github.com/zacadieux/Game-Launcher)).

- `app/` is the whole game: plain HTML and JavaScript, no build step, everything bundled so it plays offline.
  - `core.js` generates the cave, and also runs in web workers.
  - `game.js` is everything else: drawing, movement, tools, water, camp and menus.
- `desktop/` turns `app/` into the Ubuntu and Windows programs (Electron). `desktop/build.sh 1.0.1 out` builds both without publishing. Finished builds live on the `builds` branch.
- `cover.png` is the picture the launcher shows.

To run it without the launcher, serve the folder and open the address it prints: `cd app && python3 -m http.server`.

## Updating the game in Cadieux Creations

The launcher installs Underkarst from `update/latest.json` in this repo. To ship a new version:

1. Change the files in `app/`.
2. Run `./publish-update.sh 1.0.1 "What changed"` with the next version number.
3. Commit and push.

The launcher runs the Ubuntu or Windows program by default; the browser version is under Options > Play in. Both share the same saves.

Launchers pick it up within about 30 minutes, or right away with **Check for updates**, and install it automatically when auto-update is on. Saves stay between updates.

## Credits

Built with [Three.js](https://threejs.org) r160 (MIT). Saira and Saira Condensed fonts by Omnibus-Type (SIL Open Font License, `app/fonts/LICENSE.txt`).
