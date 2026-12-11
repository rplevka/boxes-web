# Vendored 3D viewer

This directory contains the built single-file viewer from
[boxes.py-3dviz](https://github.com/tfabien/boxes.py-3dviz) by tfabien, plus the
three.js files it needs.

- Upstream commit: `900bb90d55e603ab10bf792ce220634001eb06e1` (2026-10-26)
- Built page: <https://tfabien.github.io/boxes.py-3dviz/>
- License: GNU GPL v3.0 (see `LICENSE`), same as Boxes.py Studio.

## What was changed

`index.html` is the upstream built page with only the two CDN script sources
replaced by local copies:

- `https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js` -> `three.min.js`
- `https://cdn.jsdelivr.net/npm/three@0.128.0/examples/js/controls/OrbitControls.js` -> `OrbitControls.js`

No generator data, layout, or rendering code was edited. The page is loaded in
an iframe with a deep link such as:

```
/static/3dviz/index.html#ClosedBox&lang=en&mode=3d&ui=0&rotate=0&explode=0&p_x=120
```

`ui=0` hides the upstream sidebar so the canvas fills the embedded panel.

`SVGLoader.js` is the three.js r128 example loader. It is used by
`../viewer3d.js` for the generic extruded-cut-sheet fallback, not by the
vendored page.

## Supported generators

The viewer has hand-written assembly models for 36 generators. The app exposes
that list as `preview3d` in `/api/generators/{name}`; keep
`THREE_D_GENERATORS` in `app/boxes_service.py` in sync when updating the
vendored page. Generators outside the list use the flat 3D view instead.

## Content Security Policy

The built page is a single HTML file with one inline script, so responses under
`/static/3dviz/` get a scoped CSP that allows inline scripts. The rest of the
app keeps `script-src 'self'`. See `app/main.py`.
