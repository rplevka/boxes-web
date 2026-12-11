/* Flat 3D preview: extrude the cut-sheet parts to the material thickness.
 *
 * This is the fallback for generators that have no hand-written assembly model
 * in boxes.py-3dviz.  It is deliberately geometry-only: the SVG is the source
 * of truth, so every generator works and holes are cut out of the panels.
 */
(() => {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";

  function bbox(points) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const point of points) {
      if (point.x < minX) minX = point.x;
      if (point.y < minY) minY = point.y;
      if (point.x > maxX) maxX = point.x;
      if (point.y > maxY) maxY = point.y;
    }
    return {
      minX,
      minY,
      maxX,
      maxY,
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
    };
  }

  function insideBox(outer, inner) {
    const eps = 0.01;
    return (
      inner.minX >= outer.minX - eps &&
      inner.maxX <= outer.maxX + eps &&
      inner.minY >= outer.minY - eps &&
      inner.maxY <= outer.maxY + eps
    );
  }

  function pointInPolygon(x, y, points) {
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const xi = points[i].x;
      const yi = points[i].y;
      const xj = points[j].x;
      const yj = points[j].y;
      if (
        yi > y !== yj > y &&
        x < ((xj - xi) * (y - yi)) / (yj - yi) + xi
      ) {
        inside = !inside;
      }
    }
    return inside;
  }

  /* Turn one <g> into one or more shapes.  Boxes.py writes the outer contour
   * and every hole as separate <path> elements in the same group, so the
   * smaller contours have to be re-attached as holes explicitly. */
  function shapesForGroup(paths) {
    const parsed = [];
    for (const path of paths) {
      let shapes;
      try {
        shapes = path.toShapes(true);
      } catch (_) {
        continue;
      }
      for (const shape of shapes) {
        const points = shape.getPoints(24).map((p) => new THREE.Vector2(p.x, -p.y));
        if (points.length < 3) continue;
        parsed.push({
          shape,
          points,
          box: bbox(points),
          area: Math.abs(THREE.ShapeUtils.area(points)),
        });
      }
    }

    parsed.sort((a, b) => b.area - a.area);
    const outers = [];
    for (const item of parsed) {
      let parent = null;
      for (const outer of outers) {
        if (!insideBox(outer.box, item.box)) continue;
        if (!pointInPolygon(item.box.cx, item.box.cy, outer.points)) continue;
        if (!parent || outer.area < parent.area) parent = outer;
      }
      if (parent) parent.holes.push(item);
      else outers.push({ ...item, holes: [] });
    }

    return outers.map((outer) => {
      const shape = new THREE.Shape(outer.points);
      for (const existing of outer.shape.holes) {
        shape.holes.push(new THREE.Path(existing.getPoints(24)));
      }
      for (const hole of outer.holes) {
        shape.holes.push(new THREE.Path(hole.points));
      }
      return shape;
    });
  }

  function buildSheet(svgText, thickness) {
    const data = new THREE.SVGLoader().parse(svgText);
    const groups = new Map();
    let fallback = 0;
    for (const path of data.paths) {
      const node = path.userData && path.userData.node;
      const parent = node && node.parentNode;
      const id = (parent && parent.id) || `p-unknown-${fallback++}`;
      if (!groups.has(id)) groups.set(id, []);
      groups.get(id).push(path);
    }

    const sheet = new THREE.Group();
    const material = new THREE.MeshStandardMaterial({
      color: 0xd8b98a,
      roughness: 0.82,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    let parts = 0;

    for (const paths of groups.values()) {
      for (const shape of shapesForGroup(paths)) {
        let geometry;
        try {
          geometry = new THREE.ExtrudeGeometry(shape, {
            depth: thickness,
            bevelEnabled: false,
            curveSegments: 12,
            steps: 1,
          });
        } catch (_) {
          continue;
        }
        sheet.add(new THREE.Mesh(geometry, material));
        parts += 1;
      }
    }

    if (!parts) {
      throw new Error("The cut sheet did not contain any closed parts.");
    }

    const initial = new THREE.Box3().setFromObject(sheet);
    const center = initial.getCenter(new THREE.Vector3());
    sheet.position.set(-center.x, -center.y, -center.z);

    const pivot = new THREE.Group();
    pivot.add(sheet);
    pivot.rotation.x = -Math.PI / 2;
    pivot.position.y = thickness / 2;
    return { pivot, parts, material };
  }

  function render(container, options) {
    const svgText = options && options.svg;
    const thickness = Math.max(0.2, Number(options && options.thickness) || 3);
    if (!svgText) throw new Error("No cut sheet is available yet.");

    const dark = document.documentElement.dataset.theme === "dark";
    const background = dark ? 0x12110f : 0x14171a;

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        powerPreference: "high-performance",
      });
    } catch (_) {
      throw new Error("WebGL is not available in this browser.");
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(background, 1);
    if (THREE.sRGBEncoding) renderer.outputEncoding = THREE.sRGBEncoding;
    renderer.domElement.setAttribute("aria-label", "3D preview of the cut parts");

    const canvas = document.createElement("div");
    canvas.className = "viewer-3d-canvas";
    canvas.append(renderer.domElement);
    container.append(canvas);

    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xffffff, 0x2a2e33, 0.95));
    const key = new THREE.DirectionalLight(0xffffff, 0.95);
    key.position.set(1, 2, 1);
    scene.add(key);
    const fill = new THREE.DirectionalLight(0xffffff, 0.35);
    fill.position.set(-1, 1, -1);
    scene.add(fill);

    const built = buildSheet(svgText, thickness);
    scene.add(built.pivot);

    const box = new THREE.Box3().setFromObject(built.pivot);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 1);
    const fov = (45 * Math.PI) / 180;
    const distance = (maxDim / (2 * Math.tan(fov / 2))) * 1.55;

    const camera = new THREE.PerspectiveCamera(45, 1, Math.max(0.1, distance / 800), distance * 20);
    const initialPosition = new THREE.Vector3(
      center.x + distance * 0.78,
      center.y + distance * 0.72,
      center.z + distance * 0.92
    );
    camera.position.copy(initialPosition);

    const controls = new THREE.OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = maxDim * 0.06;
    controls.maxDistance = maxDim * 6;
    controls.target.copy(center);
    controls.update();

    const gridSize = maxDim * 1.9;
    const grid = new THREE.GridHelper(gridSize, 24, 0x3c4248, 0x262b30);
    grid.position.y = -0.02;
    if (grid.material) {
      grid.material.transparent = true;
      grid.material.opacity = 0.38;
    }
    scene.add(grid);

    const resize = () => {
      const width = container.clientWidth || 1;
      const height = container.clientHeight || 1;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    resize();

    let observer = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(resize);
      observer.observe(container);
    } else {
      window.addEventListener("resize", resize);
    }

    let frame = 0;
    let running = false;
    const tick = () => {
      if (!running) return;
      frame = requestAnimationFrame(tick);
      controls.update();
      renderer.render(scene, camera);
    };
    const start = () => {
      if (running) return;
      running = true;
      tick();
    };
    const stop = () => {
      running = false;
      cancelAnimationFrame(frame);
    };
    start();

    return {
      parts: built.parts,
      reset() {
        camera.position.copy(initialPosition);
        controls.target.copy(center);
        controls.update();
      },
      pause: stop,
      resume: start,
      dispose() {
        stop();
        if (observer) observer.disconnect();
        else window.removeEventListener("resize", resize);
        controls.dispose();
        scene.traverse((object) => {
          if (object.geometry) object.geometry.dispose();
          if (object.material) {
            if (Array.isArray(object.material)) object.material.forEach((m) => m.dispose());
            else object.material.dispose();
          }
        });
        built.material.dispose();
        renderer.dispose();
        if (renderer.forceContextLoss) renderer.forceContextLoss();
        canvas.remove();
      },
    };
  }

  window.Boxes3D = { render, build: buildSheet };
})();
