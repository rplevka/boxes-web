# Boxes.py Studio

A fast, self-hosted web editor for [Boxes.py](https://github.com/florianfesti/boxes) — the
open-source parametric generator for laser-cut boxes, trays, shelves, gears and jigs.

Pick a generator, change the numbers, watch the cut sheet redraw, then download SVG, DXF,
PDF, PostScript, HPGL or G-code. The whole generator catalogue (183 generators) is exposed
through a small JSON API, and the front end is a single dependency-free page served by the
same container.

![Boxes.py Studio screenshot](docs/screenshot.png)

> This is an independent interface around Boxes.py. It is not an upstream project. The
> generator code, names and help texts come from Boxes.py by Florian Festi and contributors.

## What it does

- **All the generators** — searchable sidebar, nine categories, 183 generators.
- **Schema-driven forms** — every setting is discovered from the generator's `argparse`
  definition, grouped the way the author intended, with the original help text.
- **Live preview** — debounced server-side rendering, SVG shown on a paper-like cut sheet.
  Zoom with the mouse wheel or buttons, drag to pan, double-click to reset.
- **3D preview** — rotate and zoom an assembled model for the 36 generators with
  hand-written 3D models, or inspect every other generator as extruded cut parts.
  An explode slider pulls the assembly apart.
- **Material first** — material thickness and kerf are pulled out into their own group above
  the advanced sheet-layout settings.
- **Shareable links** — every non-default parameter is written into the URL, so a design can
  be bookmarked or sent to someone else.
- **Useful exports** — SVG, Ponoko SVG, PDF, DXF, G-code, HPGL/PLT, PostScript and LightBurn
  LBRN2 (the converted formats need `pstoedit`/Ghostscript, both included in the image).
- **Small and quick** — FastAPI + a vanilla JS front end, one container, in-memory render
  cache, no database, no accounts.
- **Light and dark** themes, responsive layout, keyboard search (`/`).

## Quick start

### Docker Compose

```sh
docker compose up --build
# open http://localhost:8080
```

### Portainer

The repository ships a stack definition for the local Portainer/Traefik setup:

1. **Stacks → Add stack → Repository**
2. Repository: `https://github.com/rplevka/boxes-web`
3. Compose path: `portainer-stack.yml`
4. Registry: `GHCR (rplevka)` — a `ghcr.io` credential with `read:packages`
5. Deploy.

The stack pulls `ghcr.io/rplevka/boxes-web:latest`, publishes
`http://nas.lan:8083`, and routes `https://boxes.lan` through the external `traefik`
network and the existing `*.lan` certificate.

The GHCR package is private by default. Add a Portainer registry entry for `ghcr.io`
(username `rplevka`, password a PAT with `read:packages`), make the package public in
GitHub → Packages → `boxes-web` → Package settings, or replace the image with a local
build. `.github/workflows/publish.yml` publishes `latest` and `sha-<commit>` on every
push to `main`.

- Add a DNS record for `boxes.lan` → the Portainer host (Pi-hole/router), or set
  `BOXES_HOST` when deploying.
- The public host defaults to `boxes.plevka.cz` with the `le` certificate resolver and
  HTTP basic auth. Set `BOXES_PUBLIC_HOST` to change it.
- Set `BOXES_AUTH_USERS` in the stack environment to the htpasswd-style user list,
  for example `honza:$$2b$$12$$...`. Double every `$` in a bcrypt hash: Compose
  interpolates `$name` in the environment value. A missing value makes the stack
  fail instead of exposing an unprotected public route.
- Change `BOXES_PORT` if `8083` is taken.
- The direct port remains useful while DNS is being set up, but it bypasses the
  public basic-auth middleware. Keep it LAN-only.

The stack expects the external `traefik` network to exist, like the other stacks on the NAS.
Remove the `traefik` network and labels if you only want the direct LAN port.

### Local development

```sh
python3 -m venv .venv
.venv/bin/pip install -r requirements-dev.txt
.venv/bin/uvicorn app.main:app --reload
# open http://127.0.0.1:8000
```

Run the tests:

```sh
.venv/bin/pytest -q
```

## API

The front end uses four endpoints; they are also usable on their own.

| Method | Path | What it returns |
| --- | --- | --- |
| `GET` | `/api/health` | `{"status":"ok", ...}` |
| `GET` | `/api/generators` | groups + generator summaries |
| `GET` | `/api/generators/{name}` | full parameter schema and available formats |
| `POST` | `/api/render` | rendered bytes (SVG by default) |
| `GET` | `/api/generators/{name}/formats` | formats supported by one generator |

The generator schema also carries `preview3d`: `true` when the vendored
boxes.py-3dviz viewer has an assembly model for that generator, `false` when
the editor should use the extruded-cut-sheet fallback.

Render a box and save the SVG:

```sh
curl -sS -X POST http://localhost:8080/api/render \
  -H 'Content-Type: application/json' \
  -d '{
    "generator": "ClosedBox",
    "params": {"x": 120, "y": 90, "h": 60, "thickness": 4, "burn": 0.12}
  }' -o box.svg
```

Ask for a DXF download:

```sh
curl -sS -X POST http://localhost:8080/api/render \
  -H 'Content-Type: application/json' \
  -d '{
    "generator": "ClosedBox",
    "params": {"x": 120, "y": 90, "h": 60},
    "format": "dxf",
    "download": true
  }' -o box.dxf
```

The OpenAPI schema is at `/api/openapi.json` (the interactive docs are intentionally
disabled so the app can keep a strict Content-Security-Policy).

### How parameters map

The schema is a direct reflection of the generator's `argparse` parser:

- floats and ints become number fields,
- `boolarg` becomes a toggle,
- arguments with `choices` become a select,
- everything else is text (or a textarea when the default contains newlines),
- the `format`, `input` and `output` arguments are handled by the server and hidden.

A render request takes `params` keyed by the long option name, e.g. `{"x": 120}` becomes
`--x=120`. Invalid keys and values are rejected with `400` and the argparse message.

## 3D preview

The **3D** tab is an assembled, orbitable view for the generators that have a
hand-written model in [boxes.py-3dviz](https://github.com/tfabien/boxes.py-3dviz):
`ABox`, `AngledBox`, `BasedBox`, `BayonetBox`, `BrickSorter`, `CardBox`,
`ClosedBox`, `Console`, `Console2`, `Crate`, `DiceBox`, `DisplayCase`,
`ElectronicsBox`, `EngravingFrame`, `FlexBox`, `FlexBox2`, `FlexBox4`, `FlexBox5`,
`HalfBox`, `HingeBox`, `IntegratedHingeBox`, `Keypad`, `NotesHolder`, `OpenBox`,
`PirateChest`, `RegularBox`, `RegularStarBox`, `ShutterBox`, `SideDoorHousing`,
`SideHingeBox`, `SlidingDrawer`, `SlidingLidBox`, `StevensonScreenBox`,
`TwoPiece`, `UnevenHeightBox`, `UniversalBox`.

For everything else the tab falls back to a flat 3D view: the real SVG cut
sheet is parsed, every closed contour is extruded to the material thickness,
and holes are re-attached to their panel. It is not an assembly, but it shows
the actual parts and lets you check thickness and cutouts before cutting.

The assembled view is a visual aid from boxes.py-3dviz, not a validated
simulation: it ignores some hardware and simplifies some joints. The cut sheet
is still the authoritative geometry. The flat view has no such caveat because
it is built from the actual SVG.

Add `view=3d` to a share URL to open the 3D tab directly, for example
`/?g=ClosedBox&view=3d`.

## Security scanning

CI runs three [Trivy](https://trivy.dev/) gates:

- a filesystem scan of the repository for vulnerabilities, secrets and
  misconfiguration, failing on any `MEDIUM`, `HIGH` or `CRITICAL` finding;
- an image OS scan that fails on fixed `MEDIUM`+ vulnerabilities;
- an image library scan that fails on any `MEDIUM`+ vulnerability, fixed or not.

The OS layer is the Debian base plus `ghostscript`/`pstoedit`/ImageMagick. It
carries hundreds of unfixed Debian CVEs that no change in this repository can
resolve, so the OS gate only blocks on fixable findings. The application's
Python libraries are still held to the strict, unfixed-included policy. The
Dockerfile upgrades the base packages after `apt-get update` and removes pip,
setuptools and their bundled wheels from the runtime image; the app does not
need them, and the scanner was finding the old copies vendored inside pip.

The publish workflow builds the image, runs both image scans, and only then
tags and pushes it, so a vulnerable image never reaches GHCR `latest`. Full JSON
reports are uploaded as the `trivy-image-reports` artifact on every run.

If you want the OS gate to block on unfixed Debian CVEs too, set
`ignore-unfixed: false` on the OS scan; expect it to stay red until Debian and
the converter packages catch up.

## Project layout

```
app/
  main.py            FastAPI routes, security headers, static files
  boxes_service.py   generator registry, schema discovery, render + LRU cache
  static/
    index.html       the editor
    app.js           catalog, dynamic form, preview, URL state, downloads
    viewer3d.js      generic extruded-cut-sheet 3D viewer
    3dviz/           vendored boxes.py-3dviz page + three.js r128
    style.css        light/dark workshop UI
tests/
  test_api.py        catalog, schema, render, caching and validation tests
Dockerfile
portainer-stack.yml  Portainer/Traefik stack
docker-compose.yml   local build
```

## Design notes

- **No database.** Generators are pure functions of their arguments; the only state worth
  keeping is a bounded cache of rendered sheets.
- **One worker.** The cache and render semaphore live in the process. `--workers 1` keeps
  them coherent; a Boxes.py render is tens of milliseconds, so one process is plenty for a
  household/LAN tool.
- **Thread safety.** Each request constructs a fresh generator instance. A semaphore limits
  concurrent renders, and an LRU (64 sheets / ~3 MB) serves repeat previews.
- **3D preview.** 36 generators use the hand-written assembly models from the vendored
  boxes.py-3dviz page, embedded with `ui=0` so only the canvas shows. The other 147
  generators are extruded directly from the real cut sheet: every outline, hole and
  finger joint is present, but the panels stay in their flat sheet arrangement. The
  flat viewer is loaded lazily, so the first paint does not pay for three.js.
- **Security.** This is a LAN tool with no authentication. It executes the upstream
  generator code with user-supplied numbers and can spend CPU on a large sheet. Keep it
  behind Traefik/your LAN, do not publish it to the internet. The container runs as an
  unprivileged user and drops the obvious attack surface, but that is not a substitute for
  network controls.

## Updating Boxes.py

The upstream library is pinned in `requirements.txt` to a commit. To bump it:

1. Replace the commit hash in `requirements.txt`.
2. Rebuild and run the tests.
3. Check a handful of generators that use custom argument types (`Gears`, `ClosedBox`,
   `TrayLayout`, `FrontPanel`).

`requirements.txt` also pins FastAPI and Uvicorn so a rebuild is reproducible.

## Credits and license

- Generator library and help texts: [Boxes.py](https://github.com/florianfesti/boxes) by
  Florian Festi and contributors, GPL-3.0-or-later.
- Assembled 3D models: [boxes.py-3dviz](https://github.com/tfabien/boxes.py-3dviz) by
  tfabien, GPL-3.0. The built page is vendored under `app/static/3dviz/`; see its
  [README](app/static/3dviz/README.md) for the exact source commit and the two local
  script replacements.
- [three.js](https://threejs.org/) r128, MIT, vendored next to the viewer.
- This interface: GPL-3.0-or-later (see [LICENSE](LICENSE)), because it is a combined work
  with Boxes.py.

If you redistribute the container or a modified version, keep the source available as the
GPL requires.
