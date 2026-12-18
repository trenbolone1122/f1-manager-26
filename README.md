# F1 Manager 26

[Play the game](https://f1sim.pplx.app)

Run a team across multiple seasons, sign drivers and sponsors, develop the car, set race strategy and watch the race unfold. You can also drive a session yourself and hand the car back to the pit wall.

## Run locally

Serve the repository root over HTTP. The game uses browser modules and bundled libraries. It needs no build step, account or backend.

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [the manager](http://127.0.0.1:8000/) or [Drive](http://127.0.0.1:8000/drive.html). Use a browser with WebGL 2 and hardware acceleration. Opening the HTML as a local file will not load the game correctly.

Careers are stored in the browser for the current site. Use the in-game save download and upload controls to move a career between sites or devices.

## What's here

- `index.html`, `drive.html`, `css/` and `js/`: management, race simulation, 3D rendering, physics, audio and interface.
- `assets/`: game-ready models, binary chunks, textures, portraits, sponsor artwork and audio. Keep the chunks next to the models.
- `assets-src/`: source artwork, the full pit mechanic model, audio samples and model processing tools.
- `tools/`, `dev/` and `tests/`: build utilities, development views, synthetic fixtures and checks. Historical checks that rely on personal saves, external tools or earlier revisions need those inputs separately.
- `server/`: optional legacy save tooling. The static game does not require or deploy it.

The 24 game-ready GLBs are ordinary files. The original 49 MB pit mechanic source is stored in four lossless parts. It is not needed to play. To open the full-resolution model in a 3D editor, run `node tools/restore-mechanic.mjs`. This recreates `assets-src/pit-service/mechanic.glb` and checks its SHA-256 against the original.

## Development

For the Node smoke tests, use Node.js 20 or newer and run:

```sh
npm install
npm test
```

To produce the static v41 distribution on Linux with Bash, rsync, Node.js, Python and Pillow, run:

```sh
bash tools/build_dist.sh --out "$PWD/out/site" --skip-trace-check
```

The flag skips the check against local development traces, not asset integrity checks. Serve or deploy only the generated directory for a production site.

See [model credits](CREDITS.md), [artwork credits](assets/CREDITS.md) and [audio credits](assets/audio/CREDITS.md) for attribution. Third-party material, names, logos and trademarks remain subject to their respective rights and licenses.
