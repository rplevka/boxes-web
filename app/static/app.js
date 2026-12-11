/* Boxes.py Studio — a small, dependency-free front end. */
(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const GROUP_HUES = {
    Box: 24,
    FlexBox: 158,
    Tray: 42,
    Shelf: 205,
    WallMounted: 280,
    Holes: 340,
    Part: 95,
    Misc: 12,
    Unstable: 0,
  };

  const FORMAT_LABELS = {
    svg: "SVG",
    svg_Ponoko: "SVG (Ponoko)",
    pdf: "PDF",
    dxf: "DXF",
    gcode: "G-code",
    plt: "HPGL / PLT",
    ps: "PostScript",
    lbrn2: "LightBurn (LBRN2)",
  };

  const state = {
    catalog: null,
    generatorMap: new Map(),
    schema: null,
    schemaCache: new Map(),
    generator: null,
    params: {},
    defaults: {},
    formats: ["svg"],
    format: "svg",
    previewUrl: null,
    abort: null,
    requestId: 0,
    loadId: 0,
    zoom: 1,
    panX: 0,
    panY: 0,
    dragging: false,
    dragStart: null,
    toastTimer: null,
    previewTimer: null,
    urlTimer: null,
    mode: "2d",
    svgText: null,
    threeD: {
      key: null,
      svg: null,
      iframe: null,
      viewer: null,
      container: null,
      loadingTimer: null,
      refreshTimer: null,
      explode: 0,
    },
  };

  document.addEventListener("DOMContentLoaded", start);

  async function start() {
    initTheme();
    bindChrome();
    bindPreviewControls();
    bindFormEvents();

    try {
      const response = await fetch("/api/generators");
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      state.catalog = await response.json();
      for (const group of state.catalog.groups) {
        for (const generator of group.generators) {
          state.generatorMap.set(generator.name, { ...generator, groupTitle: group.title, hue: GROUP_HUES[group.name] ?? 24 });
        }
      }
      renderCatalog();
      $("#generator-count").textContent = state.catalog.count;
      $("#search").placeholder = `Search ${state.catalog.count} generators…`;

      const url = new URLSearchParams(window.location.search);
      const requested = url.get("g");
      const initial = readUrlParams(url);
      if (requested && state.generatorMap.has(requested)) {
        await selectGenerator(requested, initial, { replaceUrl: true });
        if (url.get("view") === "3d") setPreviewMode("3d");
      }
    } catch (error) {
      $("#catalog").innerHTML = "";
      const message = document.createElement("p");
      message.className = "catalog-loading";
      message.textContent = "Could not load the generator list. Is the API running?";
      $("#catalog").append(message);
      console.error(error);
    }
  }

  /* ------------------------------------------------------------------ theme */

  function initTheme() {
    const stored = localStorage.getItem("boxes-theme");
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const theme = stored || (prefersDark ? "dark" : "light");
    document.documentElement.dataset.theme = theme;
    updateThemeLabel();
  }

  function toggleTheme() {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("boxes-theme", next);
    updateThemeLabel();
    if (state.mode === "3d" && state.schema && !state.schema.preview3d) schedule3d(0);
  }

  function updateThemeLabel() {
    const button = $("#theme-toggle");
    const dark = document.documentElement.dataset.theme === "dark";
    button.setAttribute("aria-label", dark ? "Switch to light mode" : "Switch to dark mode");
    button.title = dark ? "Switch to light mode" : "Switch to dark mode";
  }

  /* --------------------------------------------------------------- chrome */

  function bindChrome() {
    $("#theme-toggle").addEventListener("click", toggleTheme);
    $("#menu-toggle").addEventListener("click", () => setSidebar(true));
    $("#scrim").addEventListener("click", () => setSidebar(false));
    $("#search").addEventListener("input", filterCatalog);
    $("#start-btn").addEventListener("click", () => {
      if (!state.catalog) return;
      const name = state.generatorMap.has("ClosedBox")
        ? "ClosedBox"
        : state.catalog.groups[0]?.generators[0]?.name;
      if (name) selectGenerator(name, {}, { replaceUrl: false });
    });
    $("#random-btn").addEventListener("click", () => {
      if (!state.catalog) return;
      const names = Array.from(state.generatorMap.keys());
      if (!names.length) return;
      const name = names[Math.floor(Math.random() * names.length)];
      selectGenerator(name, {}, { replaceUrl: false });
    });
    $("#reset-btn").addEventListener("click", resetDefaults);
    $("#share-btn").addEventListener("click", shareLink);
    $("#download-btn").addEventListener("click", download);
    $("#format").addEventListener("change", (event) => {
      state.format = event.target.value;
      localStorage.setItem("boxes-format", state.format);
    });

    document.addEventListener("keydown", (event) => {
      const tag = (event.target.tagName || "").toLowerCase();
      const editing = tag === "input" || tag === "textarea" || tag === "select";
      if (event.key === "/" && !editing) {
        event.preventDefault();
        $("#search").focus();
      }
      if (event.key === "Escape") {
        setSidebar(false);
        if (document.activeElement === $("#search")) $("#search").blur();
        if (document.activeElement === $("#param-filter")) $("#param-filter").blur();
      }
    });

    window.addEventListener("resize", () => {
      if (window.innerWidth > 980) setSidebar(false, true);
    });
  }

  function setSidebar(open, silent = false) {
    const sidebar = $("#sidebar");
    const scrim = $("#scrim");
    sidebar.classList.toggle("open", open);
    scrim.hidden = !open;
    $("#menu-toggle").setAttribute("aria-expanded", String(open));
    if (!open && !silent) document.body.style.removeProperty("overflow");
  }

  /* --------------------------------------------------------------- catalog */

  function renderCatalog() {
    const catalog = $("#catalog");
    catalog.innerHTML = "";

    for (const group of state.catalog.groups) {
      const section = document.createElement("section");
      section.className = "catalog-group";
      section.dataset.group = group.name;

      const label = document.createElement("div");
      label.className = "group-label";
      const title = document.createElement("span");
      title.textContent = group.title;
      const count = document.createElement("span");
      count.textContent = String(group.count);
      label.append(title, count);

      const list = document.createElement("div");
      for (const generator of group.generators) {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "gen-item";
        item.dataset.name = generator.name;
        item.dataset.search = `${generator.name} ${generator.title} ${generator.summary} ${group.title}`.toLowerCase();

        const dot = document.createElement("span");
        dot.className = "gen-dot";
        dot.style.setProperty("--hue", String(GROUP_HUES[group.name] ?? 24));

        const text = document.createElement("span");
        const name = document.createElement("span");
        name.className = "gen-name";
        name.textContent = generator.title;
        const summary = document.createElement("span");
        summary.className = "gen-summary";
        summary.textContent = generator.summary;
        text.append(name, summary);

        item.append(dot, text);
        item.addEventListener("click", () => {
          selectGenerator(generator.name, {}, { replaceUrl: false });
          setSidebar(false);
        });
        list.append(item);
      }

      section.append(label, list);
      catalog.append(section);
    }
  }

  function filterCatalog() {
    if (!state.catalog) return;
    const query = $("#search").value.trim().toLowerCase();
    let shown = 0;
    for (const section of $$(".catalog-group")) {
      let sectionShown = 0;
      for (const item of $$(".gen-item", section)) {
        const match = !query || item.dataset.search.includes(query);
        item.hidden = !match;
        if (match) sectionShown += 1;
      }
      section.hidden = sectionShown === 0;
      shown += sectionShown;
    }
    $("#generator-count").textContent = query ? `${shown}` : String(state.catalog.count);
  }

  /* ------------------------------------------------------------- generator */

  function readUrlParams(url) {
    const values = {};
    for (const [key, value] of url.entries()) {
      if (key !== "g" && key !== "view") values[key] = value;
    }
    return values;
  }

  async function selectGenerator(name, initialParams = {}, options = {}) {
    if (!state.generatorMap.has(name)) return;
    const loadId = ++state.loadId;
    state.generator = name;

    let schema;
    try {
      schema = await getSchema(name);
    } catch (error) {
      showToast(`Could not load ${name}`);
      return;
    }
    if (loadId !== state.loadId) return;

    state.schema = schema;
    state.defaults = schema.defaults;
    state.formats = schema.formats.length ? schema.formats : ["svg"];
    state.params = { ...schema.defaults };
    applyInitialParams(schema, initialParams);

    const remembered = localStorage.getItem("boxes-format");
    state.format = state.formats.includes(remembered) ? remembered : state.formats[0];
    $("#param-filter").value = "";

    renderIntro(schema);
    renderForm(schema);
    renderFormats();
    updateActive();
    updateChangedCount();

    $("#welcome").hidden = true;
    $("#workspace").hidden = false;
    $("#preview-empty").hidden = true;
    document.title = `${schema.title} — Boxes.py Studio`;

    resetView();
    reset3d();
    if (options.scroll !== false) $("#main").scrollTop = 0;
    updateUrl();
    schedulePreview(0);
    if (state.mode === "3d" && state.schema?.preview3d) schedule3d(0);
  }

  async function getSchema(name) {
    if (state.schemaCache.has(name)) return state.schemaCache.get(name);
    const response = await fetch(`/api/generators/${encodeURIComponent(name)}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const schema = await response.json();
    state.schemaCache.set(name, schema);
    return schema;
  }

  function applyInitialParams(schema, values) {
    const fields = allFields(schema);
    for (const field of fields) {
      if (!(field.key in values)) continue;
      const value = values[field.key];
      if (field.type === "bool") {
        state.params[field.key] = value === true || value === "1" || value === "true" || value === "on";
      } else {
        state.params[field.key] = String(value);
      }
    }
  }

  function allFields(schema = state.schema) {
    if (!schema) return [];
    return schema.groups.flatMap((group) => group.fields);
  }

  function renderIntro(schema) {
    $("#group-badge").textContent = schema.group_title;
    $("#generator-slug").textContent = schema.name;
    $("#generator-title").textContent = schema.title;
    $("#generator-description").innerHTML = schema.description_html || "";
    for (const link of $$("a", $("#generator-description"))) {
      link.target = "_blank";
      link.rel = "noreferrer";
    }
  }

  function updateActive() {
    for (const item of $$(".gen-item")) {
      item.classList.toggle("active", item.dataset.name === state.generator);
    }
    const active = $(`.gen-item[data-name="${cssEscape(state.generator)}"]`);
    if (active) active.scrollIntoView({ block: "nearest" });
  }

  function cssEscape(value) {
    if (window.CSS && CSS.escape) return CSS.escape(value);
    return String(value).replace(/["\\]/g, "\\$&");
  }

  /* ------------------------------------------------------------------ form */

  function renderForm(schema) {
    const form = $("#params-form");
    form.innerHTML = "";

    schema.groups.forEach((group, index) => {
      const details = document.createElement("details");
      details.className = "param-group";
      details.open = index === 0 || group.title === "Material";

      const summary = document.createElement("summary");
      const title = document.createElement("span");
      title.className = "group-title";
      title.textContent = group.title;
      const count = document.createElement("span");
      count.className = "group-count";
      count.textContent = String(group.fields.length);
      const chevron = svgIcon("M6 9l6 6 6-6", "chevron");
      summary.append(title, count, chevron);
      details.append(summary);

      for (const field of group.fields) {
        details.append(renderField(field));
      }
      form.append(details);
    });

    applyFilter($("#param-filter").value);
  }

  function renderField(field) {
    const id = `f-${field.key.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
    const wrapper = document.createElement("div");
    wrapper.className = `field${field.type === "textarea" ? " wide" : ""}`;
    wrapper.dataset.fieldKey = field.key;
    wrapper.dataset.search = `${field.key} ${field.label} ${field.help}`.toLowerCase();
    if (!isDefault(field.key)) wrapper.classList.add("changed");

    const main = document.createElement("div");
    main.className = "field-main";
    const label = document.createElement("label");
    label.className = "field-label";
    label.htmlFor = id;
    const dot = document.createElement("span");
    dot.className = "changed-dot";
    const labelText = document.createElement("span");
    labelText.textContent = field.label;
    label.append(dot, labelText);

    const help = document.createElement("div");
    help.className = "field-help";
    help.innerHTML = field.help_html || "";
    for (const link of $$("a", help)) {
      link.target = "_blank";
      link.rel = "noreferrer";
    }
    main.append(label, help);

    const control = document.createElement("div");
    control.className = "field-control";
    control.append(renderInput(field, id));

    wrapper.append(main, control);
    return wrapper;
  }

  function renderInput(field, id) {
    const value = state.params[field.key];

    if (field.type === "bool") {
      const label = document.createElement("label");
      label.className = "switch";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.id = id;
      input.dataset.key = field.key;
      input.checked = Boolean(value);
      const track = document.createElement("span");
      track.className = "track";
      const thumb = document.createElement("span");
      thumb.className = "thumb";
      track.append(thumb);
      label.append(input, track);
      return label;
    }

    if (field.type === "select") {
      const select = document.createElement("select");
      select.id = id;
      select.dataset.key = field.key;
      const choices = field.choices || [];
      if (!choices.includes(String(value)) && value !== "") {
        choices.unshift(String(value));
      }
      for (const choice of choices) {
        const option = document.createElement("option");
        option.value = choice;
        option.textContent = choice;
        select.append(option);
      }
      select.value = String(value);
      return select;
    }

    if (field.type === "textarea") {
      const textarea = document.createElement("textarea");
      textarea.id = id;
      textarea.dataset.key = field.key;
      textarea.rows = 3;
      textarea.value = value ?? "";
      return textarea;
    }

    const input = document.createElement("input");
    input.id = id;
    input.dataset.key = field.key;
    input.type = field.type === "int" || field.type === "float" ? "number" : "text";
    if (input.type === "number") {
      input.step = field.step || "any";
      input.inputMode = field.type === "int" ? "numeric" : "decimal";
    }
    input.value = value ?? "";
    return input;
  }

  function bindFormEvents() {
    const form = $("#params-form");
    form.addEventListener("input", onFieldChange);
    form.addEventListener("change", onFieldChange);
    $("#param-filter").addEventListener("input", (event) => applyFilter(event.target.value));
  }

  function onFieldChange(event) {
    const target = event.target;
    const key = target.dataset.key;
    if (!key) return;
    const field = allFields().find((item) => item.key === key);
    if (!field) return;

    state.params[key] = field.type === "bool" ? target.checked : target.value;
    const wrapper = target.closest(".field");
    if (wrapper) wrapper.classList.toggle("changed", !isDefault(key));
    updateChangedCount();
    updateUrlSoon();
    schedulePreview();
    if (state.schema?.preview3d) schedule3d();
  }

  function applyFilter(query) {
    const needle = (query || "").trim().toLowerCase();
    for (const section of $$(".param-group")) {
      let visible = 0;
      for (const field of $$(".field", section)) {
        const match = !needle || field.dataset.search.includes(needle);
        field.hidden = !match;
        if (match) visible += 1;
      }
      section.hidden = visible === 0;
      if (needle && visible > 0) section.open = true;
    }
  }

  function updateChangedCount() {
    const count = allFields().filter((field) => !isDefault(field.key)).length;
    $("#changed-count").textContent = `${count} changed`;
    $("#changed-count").classList.toggle("subtle", count === 0);
  }

  function isDefault(key) {
    const field = allFields().find((item) => item.key === key);
    if (!field) return true;
    const current = state.params[key];
    if (field.type === "bool") return Boolean(current) === Boolean(field.default);
    if (field.type === "int" || field.type === "float") {
      if (current === "" || current === null || current === undefined) return field.default === "";
      return Number(current) === Number(field.default);
    }
    return String(current ?? "") === String(field.default ?? "");
  }

  function resetDefaults() {
    state.params = { ...state.defaults };
    renderForm(state.schema);
    updateChangedCount();
    updateUrl();
    schedulePreview(0);
    if (state.schema?.preview3d) schedule3d(0);
    showToast("Defaults restored");
  }

  /* --------------------------------------------------------------- preview */

  function bindPreviewControls() {
    $("#zoom-in").addEventListener("click", () => setZoom(state.zoom * 1.25));
    $("#zoom-out").addEventListener("click", () => setZoom(state.zoom / 1.25));
    $("#zoom-reset").addEventListener("click", resetView);
    $("#fit-btn").addEventListener("click", resetView);
    $("#tab-2d").addEventListener("click", () => setPreviewMode("2d"));
    $("#tab-3d").addEventListener("click", () => setPreviewMode("3d"));
    $("#view3d-reset").addEventListener("click", reset3dView);
    $("#explode").addEventListener("input", (event) => {
      state.threeD.explode = Number(event.target.value) || 0;
      schedule3d(120);
    });

    const stage = $("#preview-stage");
    stage.addEventListener(
      "wheel",
      (event) => {
        if (state.mode === "3d") return;
        event.preventDefault();
        const factor = Math.exp(-event.deltaY * 0.0015);
        setZoom(state.zoom * factor);
      },
      { passive: false }
    );

    const sheet = $("#sheet");
    sheet.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      state.dragging = true;
      state.dragStart = { x: event.clientX, y: event.clientY, panX: state.panX, panY: state.panY };
      sheet.classList.add("dragging");
      sheet.setPointerCapture(event.pointerId);
    });
    sheet.addEventListener("pointermove", (event) => {
      if (!state.dragging || !state.dragStart) return;
      state.panX = state.dragStart.panX + (event.clientX - state.dragStart.x);
      state.panY = state.dragStart.panY + (event.clientY - state.dragStart.y);
      applyTransform();
    });
    const stopDrag = (event) => {
      state.dragging = false;
      state.dragStart = null;
      sheet.classList.remove("dragging");
      if (sheet.hasPointerCapture?.(event.pointerId)) sheet.releasePointerCapture(event.pointerId);
    };
    sheet.addEventListener("pointerup", stopDrag);
    sheet.addEventListener("pointercancel", stopDrag);
    sheet.addEventListener("dblclick", resetView);
  }

  function schedulePreview(delay = 300) {
    clearTimeout(state.previewTimer);
    state.previewTimer = setTimeout(preview, delay);
  }

  async function preview() {
    if (!state.schema || !state.generator) return;
    const id = ++state.requestId;
    state.abort?.abort();
    const controller = new AbortController();
    state.abort = controller;

    const started = performance.now();
    $("#preview-loading").hidden = false;
    $("#preview-error").hidden = true;
    $("#preview-img").style.opacity = "0.35";

    try {
      const response = await fetch("/api/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          generator: state.generator,
          params: cleanParams(),
          format: "svg",
        }),
      });

      if (!response.ok) {
        let message = `Render failed (${response.status})`;
        try {
          const body = await response.json();
          if (body.error) message = body.error;
        } catch (_) {
          /* not JSON */
        }
        throw new Error(message);
      }

      const blob = await response.blob();
      if (id !== state.requestId) return;
      state.svgText = await blob.text();
      if (id !== state.requestId) return;

      if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
      state.previewUrl = URL.createObjectURL(blob);
      const image = $("#preview-img");
      image.onload = () => {
        if (id !== state.requestId) return;
        $("#preview-loading").hidden = true;
        image.style.opacity = "1";
        $("#preview-empty").hidden = true;
      };
      image.onerror = () => {
        if (id !== state.requestId) return;
        $("#preview-loading").hidden = true;
        showPreviewError("The generated SVG could not be displayed.");
      };
      image.src = state.previewUrl;
      image.hidden = false;

      const renderMs = Number(response.headers.get("x-boxes-render-ms") || 0);
      const total = Math.max(1, Math.round(performance.now() - started));
      const cached = response.headers.get("x-boxes-cache") === "hit";
      $("#render-meta").textContent = `${cached ? "cached" : `${renderMs || total} ms`} · ${formatBytes(blob.size)}`;
      if (state.mode === "3d" && !state.schema.preview3d) schedule3d(0);
    } catch (error) {
      if (error.name === "AbortError") return;
      if (id !== state.requestId) return;
      $("#preview-loading").hidden = true;
      $("#preview-img").style.opacity = "0.35";
      const message = error.message || "Render failed";
      showPreviewError(message);
      if (state.mode === "3d" && !state.schema?.preview3d) {
        show3dError(friendlyError(message));
      }
    }
  }

  function showPreviewError(message) {
    const box = $("#preview-error");
    const title = document.createElement("strong");
    title.textContent = "Preview failed";
    const detail = document.createElement("span");
    detail.textContent = friendlyError(message);
    box.replaceChildren(title, detail);
    box.hidden = false;
  }

  function friendlyError(message) {
    if (message.includes("requires --layout")) {
      return "This generator needs a layout. Fill in the Layout field below and the cut sheet will appear.";
    }
    if (message.includes("invalid float value")) {
      return "One of the numbers is not valid. Check the highlighted values and try again.";
    }
    return message;
  }

  function cleanParams() {
    const out = {};
    for (const field of allFields()) {
      const value = state.params[field.key];
      if (field.type === "bool") {
        out[field.key] = Boolean(value);
      } else if (value !== "" && value !== null && value !== undefined) {
        out[field.key] = value;
      }
    }
    return out;
  }

  function setZoom(value) {
    state.zoom = Math.min(6, Math.max(0.2, value));
    applyTransform();
  }

  function resetView() {
    state.zoom = 1;
    state.panX = 0;
    state.panY = 0;
    applyTransform();
  }

  function applyTransform() {
    $("#preview-img").style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.zoom})`;
    $("#zoom-reset").textContent = `${Math.round(state.zoom * 100)}%`;
  }

  /* ------------------------------------------------------------------- 3D */

  const scriptCache = new Map();

  function loadScript(src) {
    if (scriptCache.has(src)) return scriptCache.get(src);
    const promise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`Could not load ${src}`));
      document.head.append(script);
    });
    scriptCache.set(src, promise);
    return promise;
  }

  function setPreviewMode(mode) {
    if (!state.schema) return;
    state.mode = mode;
    const is3d = mode === "3d";

    $("#tab-2d").classList.toggle("active", !is3d);
    $("#tab-2d").setAttribute("aria-selected", String(!is3d));
    $("#tab-3d").classList.toggle("active", is3d);
    $("#tab-3d").setAttribute("aria-selected", String(is3d));
    $("#preview-title").textContent = is3d ? "3D preview" : "Cut sheet";
    $("#render-meta").hidden = is3d;
    $("#zoom-controls").hidden = is3d;
    $("#fit-btn").hidden = is3d;
    $("#view3d-controls").hidden = !is3d;
    $("#viewer-3d").hidden = !is3d;

    if (is3d) {
      ensure3d();
    } else {
      state.threeD.viewer?.pause?.();
    }
    updateUrl();
  }

  function ensure3d() {
    if (!state.schema || !state.generator) return;
    const explode = $(".explode-control");
    if (explode) explode.hidden = !state.schema.preview3d;
    state.threeD.viewer?.resume?.();
    if (state.schema.preview3d) showAssembled3d();
    else showFlat3d();
  }

  function build3dHash() {
    const params = cleanParams();
    const parts = [
      encodeURIComponent(state.generator),
      "lang=en",
      "mode=3d",
      "ui=0",
      "rotate=0",
      `explode=${state.threeD.explode}`,
    ];
    for (const key of Object.keys(params).sort()) {
      let value = params[key];
      if (typeof value === "boolean") value = value ? "1" : "0";
      if (value === "") continue;
      parts.push(`p_${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
    }
    return parts.join("&");
  }

  function showAssembled3d() {
    const hash = build3dHash();
    const current = state.threeD.iframe;
    if (current && state.threeD.key === hash && $("#viewer-3d-error").hidden) {
      hide3dError();
      return;
    }

    disposeFlat3d();
    state.threeD.key = hash;
    hide3dError();
    set3dHint("Assembled");
    show3dLoading("Building 3D assembly…");

    if (current) current.remove();
    const iframe = document.createElement("iframe");
    iframe.title = `${state.generator} 3D preview`;
    iframe.loading = "eager";
    iframe.src = `/static/3dviz/index.html?v=${Date.now()}#${hash}`;
    iframe.addEventListener("load", () => {
      if (state.threeD.iframe !== iframe) return;
      clearTimeout(state.threeD.loadingTimer);
      hide3dLoading();
      try {
        // The vendored page sizes its canvas before `ui=0` hides the sidebar.
        // A resize event makes it fill the iframe, and the upstream mode
        // switcher is replaced by this app's 2D/3D tabs.
        const doc = iframe.contentDocument;
        if (doc && doc.head && !doc.getElementById("boxes-studio-embed-style")) {
          const style = doc.createElement("style");
          style.id = "boxes-studio-embed-style";
          style.textContent = "#views{display:none!important}";
          doc.head.append(style);
        }
        iframe.contentWindow.dispatchEvent(new Event("resize"));
      } catch (_) {
        /* same-origin; ignore */
      }
      let checks = 0;
      const checkCanvas = () => {
        if (state.threeD.iframe !== iframe) return;
        let canvas = null;
        try {
          const doc = iframe.contentDocument;
          canvas = doc && doc.querySelector("canvas");
        } catch (_) {
          /* same-origin; retry */
        }
        if (!canvas) {
          checks += 1;
          if (checks < 24) {
            setTimeout(checkCanvas, 250);
            return;
          }
          show3dError(
            "The 3D viewer could not start. Check that WebGL is enabled, then reload."
          );
          return;
        }
        try {
          const gl = canvas.getContext("webgl2") || canvas.getContext("webgl");
          if (!gl) {
            show3dError(
              "WebGL is not available in this browser. The 2D cut sheet still works."
            );
          }
        } catch (_) {
          /* the page owns the context; ignore */
        }
      };
      setTimeout(checkCanvas, 250);
    });
    state.threeD.iframe = iframe;
    $("#viewer-3d").append(iframe);

    clearTimeout(state.threeD.loadingTimer);
    state.threeD.loadingTimer = setTimeout(() => {
      if (state.threeD.iframe === iframe) {
        hide3dLoading();
        show3dError("The 3D viewer is taking too long to load. Try switching away and back.");
      }
    }, 15000);
  }

  function disposeFlat3d() {
    if (state.threeD.viewer) {
      state.threeD.viewer.dispose();
      state.threeD.viewer = null;
    }
    if (state.threeD.container) {
      state.threeD.container.remove();
      state.threeD.container = null;
    }
    state.threeD.svg = null;
  }

  function showFlat3d(force = false) {
    if (state.threeD.iframe) {
      state.threeD.iframe.remove();
      state.threeD.iframe = null;
      state.threeD.key = null;
    }
    if (state.threeD.viewer && !force && state.threeD.svg === state.svgText) {
      hide3dError();
      state.threeD.viewer.resume?.();
      return;
    }

    disposeFlat3d();
    const svg = state.svgText;
    if (!svg) {
      show3dLoading("Waiting for the cut sheet…");
      return;
    }

    const generator = state.generator;
    set3dHint("Flat parts");
    show3dLoading("Building 3D view…");
    hide3dError();

    (async () => {
      try {
        await loadScript("/static/3dviz/three.min.js");
        await loadScript("/static/3dviz/SVGLoader.js");
        await loadScript("/static/viewer3d.js");
        if (state.generator !== generator || state.svgText !== svg) return;
        if (state.mode !== "3d" || !state.schema || state.schema.preview3d) return;

        const container = document.createElement("div");
        container.className = "viewer-3d-canvas";
        $("#viewer-3d").append(container);
        state.threeD.container = container;
        const viewer = window.Boxes3D.render(container, {
          svg,
          thickness: flatThickness(),
        });
        state.threeD.viewer = viewer;
        state.threeD.svg = svg;
        hide3dLoading();
      } catch (error) {
        disposeFlat3d();
        hide3dLoading();
        show3dError(error.message || "Could not build the 3D preview.");
      }
    })();
  }

  function flatThickness() {
    const value = state.params.thickness ?? state.defaults.thickness ?? 3;
    const thickness = Number(value);
    return Number.isFinite(thickness) && thickness > 0 ? thickness : 3;
  }

  function schedule3d(delay = 350) {
    clearTimeout(state.threeD.refreshTimer);
    state.threeD.refreshTimer = setTimeout(() => {
      if (state.mode !== "3d" || !state.schema) return;
      if (state.schema.preview3d) showAssembled3d();
      else showFlat3d(true);
    }, delay);
  }

  function reset3d() {
    clearTimeout(state.threeD.refreshTimer);
    clearTimeout(state.threeD.loadingTimer);
    if (state.threeD.iframe) {
      state.threeD.iframe.remove();
      state.threeD.iframe = null;
    }
    disposeFlat3d();
    state.threeD.key = null;
    state.threeD.svg = null;
    state.svgText = null;
    state.threeD.explode = 0;
    $("#explode").value = "0";
    hide3dLoading();
    hide3dError();
    $("#viewer-3d").hidden = state.mode !== "3d";
    if (state.mode === "3d") show3dLoading("Building 3D view…");
  }

  function reset3dView() {
    if (state.threeD.viewer) {
      state.threeD.viewer.reset();
      return;
    }
    if (state.threeD.iframe && state.threeD.iframe.contentWindow) {
      show3dLoading("Resetting view…");
      state.threeD.iframe.contentWindow.location.reload();
    }
  }

  function set3dHint(kind) {
    const touch = window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
    const motion = touch ? "drag to rotate · pinch to zoom" : "drag to rotate · scroll to zoom";
    $("#viewer-3d-hint").textContent = `${kind} · ${motion}`;
  }

  function show3dLoading(message) {
    const loading = $("#viewer-3d-loading");
    loading.lastElementChild.textContent = message || "Building 3D view…";
    loading.hidden = false;
  }

  function hide3dLoading() {
    $("#viewer-3d-loading").hidden = true;
  }

  function show3dError(message) {
    const box = $("#viewer-3d-error");
    box.textContent = message;
    box.hidden = false;
    hide3dLoading();
  }

  function hide3dError() {
    $("#viewer-3d-error").hidden = true;
  }

  function formatBytes(bytes) {
    if (!bytes) return "0 KB";
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  /* -------------------------------------------------------------- downloads */

  function renderFormats() {
    const select = $("#format");
    select.innerHTML = "";
    for (const format of state.formats) {
      const option = document.createElement("option");
      option.value = format;
      option.textContent = FORMAT_LABELS[format] || format;
      select.append(option);
    }
    select.value = state.format;
  }

  async function download() {
    if (!state.schema) return;
    const button = $("#download-btn");
    const original = button.innerHTML;
    button.disabled = true;
    button.textContent = "Preparing…";
    try {
      const response = await fetch("/api/render", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          generator: state.generator,
          params: cleanParams(),
          format: state.format,
          download: true,
        }),
      });
      if (!response.ok) {
        let message = `Download failed (${response.status})`;
        try {
          const body = await response.json();
          if (body.error) message = body.error;
        } catch (_) {
          /* not JSON */
        }
        throw new Error(message);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${state.generator}.${extensionFor(state.format)}`;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      showToast(`Downloaded ${link.download}`);
    } catch (error) {
      showToast(error.message || "Download failed");
    } finally {
      button.disabled = false;
      button.innerHTML = original;
    }
  }

  function extensionFor(format) {
    return format === "svg_Ponoko" ? "svg" : format;
  }

  async function shareLink() {
    updateUrl();
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
      showToast("Link copied to clipboard");
    } catch (_) {
      const input = document.createElement("input");
      input.value = url;
      document.body.append(input);
      input.select();
      try {
        document.execCommand("copy");
        showToast("Link copied to clipboard");
      } catch (error) {
        showToast("Could not copy the link");
      }
      input.remove();
    }
  }

  /* ------------------------------------------------------------------- url */

  function updateUrlSoon() {
    clearTimeout(state.urlTimer);
    state.urlTimer = setTimeout(updateUrl, 350);
  }

  function updateUrl() {
    if (!state.schema) return;
    const params = new URLSearchParams();
    params.set("g", state.generator);
    if (state.mode === "3d") params.set("view", "3d");
    for (const field of allFields()) {
      if (isDefault(field.key)) continue;
      const value = state.params[field.key];
      if (field.type === "bool") params.set(field.key, value ? "1" : "0");
      else if (value !== "" && value !== null && value !== undefined) params.set(field.key, value);
    }
    const next = `${window.location.pathname}?${params.toString()}`;
    window.history.replaceState(null, "", next);
  }

  /* ----------------------------------------------------------------- toast */

  function showToast(message) {
    const toast = $("#toast");
    toast.textContent = message;
    toast.classList.add("show");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => toast.classList.remove("show"), 2200);
  }

  /* ------------------------------------------------------------------ misc */

  function svgIcon(path, className) {
    const namespace = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(namespace, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("class", className);
    const pathElement = document.createElementNS(namespace, "path");
    pathElement.setAttribute("d", path);
    svg.append(pathElement);
    return svg;
  }
})();
