"""Thin, cache-friendly adapter around the Boxes.py generator library."""

from __future__ import annotations

import argparse
import inspect
import re
import threading
import time
from collections import OrderedDict
from functools import cache, lru_cache
from typing import Any

import boxes
import boxes.generators
from markdown import markdown

UPSTREAM = "https://github.com/florianfesti/boxes"
DOCS = "https://florianfesti.github.io/boxes/html/index.html"

# Parameters that make no sense for a browser renderer.  ``format`` is chosen
# separately by the API caller, input/output are command line only.
RESERVED = {"input", "output", "format"}

MEDIA_TYPES = {
    "svg": "image/svg+xml",
    "svg_Ponoko": "image/svg+xml",
    "ps": "application/postscript",
    "lbrn2": "application/x-lbrn2",
    "dxf": "image/vnd.dxf",
    "plt": "application/vnd.hp-hpgl",
    "gcode": "text/plain; charset=utf-8",
    "pdf": "application/pdf",
}

EXTENSIONS = {
    "svg": "svg",
    "svg_Ponoko": "svg",
    "ps": "ps",
    "lbrn2": "lbrn2",
    "dxf": "dxf",
    "plt": "plt",
    "gcode": "gcode",
    "pdf": "pdf",
}

# Generators covered by the vendored boxes.py-3dviz viewer.  That project has
# hand-written 3D assembly models; the other generators get the generic
# extruded-cut-sheet view instead.  Keep this list in sync with
# static/3dviz/README.md when the upstream viewer gains a generator.
THREE_D_GENERATORS = frozenset(
    {
        "ABox",
        "AngledBox",
        "BasedBox",
        "BayonetBox",
        "BrickSorter",
        "CardBox",
        "ClosedBox",
        "Console",
        "Console2",
        "Crate",
        "DiceBox",
        "DisplayCase",
        "ElectronicsBox",
        "EngravingFrame",
        "FlexBox",
        "FlexBox2",
        "FlexBox4",
        "FlexBox5",
        "HalfBox",
        "HingeBox",
        "IntegratedHingeBox",
        "Keypad",
        "NotesHolder",
        "OpenBox",
        "PirateChest",
        "RegularBox",
        "RegularStarBox",
        "ShutterBox",
        "SideDoorHousing",
        "SideHingeBox",
        "SlidingDrawer",
        "SlidingLidBox",
        "StevensonScreenBox",
        "TwoPiece",
        "UnevenHeightBox",
        "UniversalBox",
    }
)


class BadRequest(Exception):
    """The caller sent something Boxes.py cannot render."""


class NotFound(Exception):
    """No such generator."""


class _ThrowingArgumentParser(argparse.ArgumentParser):
    """Make argparse errors catchable instead of calling sys.exit()."""

    def error(self, message: str):  # noqa: D401 - argparse API
        raise BadRequest(message)


# Boxes.py looks up this module global when it builds a generator's parser.
# Patch it before the first generator is instantiated.
boxes.ArgumentParser = _ThrowingArgumentParser  # type: ignore[assignment]


def _build_registry() -> dict[str, type[boxes.Boxes]]:
    registry: dict[str, type[boxes.Boxes]] = {}
    for cls in boxes.generators.getAllBoxGenerators().values():
        if getattr(cls, "webinterface", False):
            registry[cls.__name__] = cls
    return registry


GENERATORS = _build_registry()
GROUP_ORDER = [group.name for group in boxes.generators.ui_groups]
GROUP_META = {group.name: group for group in boxes.generators.ui_groups}


_INFO_LINK = re.compile(
    r"\s*\[[^\]]*\]\(https://florianfesti\.github\.io/boxes/html/usermanual\.html#[^)]*\)"
)


def _prettify(name: str) -> str:
    text = re.sub(r"(?<=[a-z0-9])(?=[A-Z])", " ", name)
    return re.sub(r"^([A-Z])([A-Z][a-z])", r"\1 \2", text)


def _plain(text: str | None) -> str:
    text = _INFO_LINK.sub("", text or "")
    return re.sub(r"\s+", " ", text.replace("`", "")).strip()


def _description(cls: type[boxes.Boxes]) -> tuple[str, str]:
    box = cls()
    doc = inspect.cleandoc(box.__doc__ or "")
    extra = inspect.cleandoc(box.description or "")
    text = "\n\n".join(part for part in (doc, extra) if part)
    return text, markdown(text, extensions=["extra", "sane_lists"])


def _summary(cls: type[boxes.Boxes]) -> str:
    doc = inspect.cleandoc(cls.__doc__ or "")
    first = doc.split("\n\n", 1)[0]
    first = _plain(first)
    if len(first) > 170:
        return first[:167].rstrip() + "…"
    return first


def _is_help(action: argparse.Action) -> bool:
    return isinstance(action, argparse._HelpAction) or action.dest in ("help",)


def _field_type(action: argparse.Action) -> str:
    if isinstance(action.type, boxes.BoolArg):
        return "bool"
    if action.choices is not None:
        return "select"
    if action.type is int:
        return "int"
    if action.type is float:
        return "float"
    default = action.default
    if isinstance(default, str) and "\n" in default:
        return "textarea"
    return "text"


def _default_for(action: argparse.Action, field_type: str) -> Any:
    default = action.default
    if field_type == "bool":
        if isinstance(default, str):
            return default.strip().lower() not in ("", "0", "false", "none", "off")
        return bool(default)
    if field_type == "select":
        return "" if default is None else str(default)
    if field_type in ("int", "float"):
        return "" if default is None else default
    if default is None:
        return ""
    return str(default)


def _help_html(text: str) -> str:
    html = markdown(_INFO_LINK.sub("", text), extensions=["extra", "sane_lists"])
    if html.startswith("<p>") and html.endswith("</p>") and html.count("<p>") == 1:
        html = html[3:-4]
    return html


def _ordered_groups(box: boxes.Boxes) -> list[argparse._ArgumentGroup]:
    """Main generator arguments first, edge/part settings next, defaults last."""
    main: list[argparse._ArgumentGroup] = []
    other: list[argparse._ArgumentGroup] = []
    defaults: list[argparse._ArgumentGroup] = []
    main_title = f"{box.__class__.__name__} Settings"

    for group in box.argparser._action_groups:
        if not group._group_actions:
            continue
        title = (group.title or "").strip()
        if title == "positional arguments":
            continue
        if title.lower().startswith("default"):
            defaults.append(group)
        elif title in (main_title, "options"):
            main.append(group)
        else:
            other.append(group)
    return main + other + defaults


@cache
def get_schema(name: str) -> dict[str, Any]:
    cls = GENERATORS.get(name)
    if cls is None:
        raise NotFound(f"Unknown generator: {name}")

    box = cls()
    groups: list[dict[str, Any]] = []
    defaults: dict[str, Any] = {}

    for group in _ordered_groups(box):
        fields: list[dict[str, Any]] = []
        prefix = getattr(group, "prefix", None)
        seen: set[str] = set()
        for action in group._group_actions:
            if _is_help(action) or not action.option_strings:
                continue
            long_options = [
                opt for opt in action.option_strings if opt.startswith("--")
            ]
            option = long_options[0] if long_options else action.option_strings[0]
            key = option.lstrip("-")
            if key in RESERVED or key in seen:
                continue
            seen.add(key)

            field_type = _field_type(action)
            default = _default_for(action, field_type)
            label = key
            if prefix and key.startswith(prefix + "_"):
                label = key[len(prefix) + 1 :]
            label = label.replace("_", " ")

            help_text = action.help or ""
            field = {
                "key": key,
                "label": label,
                "type": field_type,
                "default": default,
                "choices": (
                    [str(choice) for choice in action.choices]
                    if action.choices
                    else None
                ),
                "help": _plain(help_text),
                "help_html": _help_html(help_text),
                "step": "1" if field_type == "int" else "any",
            }
            fields.append(field)
            defaults[key] = default

        if not fields:
            continue
        groups.append(
            {
                "title": group.title or "Settings",
                "is_default": group.title.strip().lower().startswith("default"),
                "fields": fields,
            }
        )

    # Pull the two material settings out of "Default Settings" so they are
    # visible without digging through drawing/output options.
    material: dict[str, Any] | None = None
    drawing: dict[str, Any] | None = None
    regular: list[dict[str, Any]] = []
    for group in groups:
        if not group["is_default"]:
            regular.append(group)
            continue
        material_keys = ("thickness", "burn")
        material_fields = [
            f for f in group["fields"] if f["key"] in material_keys
        ]
        rest = [f for f in group["fields"] if f["key"] not in material_keys]
        if material_fields:
            material = {
                "title": "Material",
                "is_default": True,
                "fields": material_fields,
            }
        if rest:
            drawing = {
                "title": "Drawing & output",
                "is_default": True,
                "fields": rest,
            }

    if material:
        regular[1:1] = [material]
    if drawing:
        regular.append(drawing)
    groups = regular

    description_text, description_html = _description(cls)
    group = getattr(cls, "ui_group", "Misc")
    meta = GROUP_META.get(group)

    return {
        "name": name,
        "title": _prettify(name),
        "group": group,
        "group_title": getattr(meta, "title", group),
        "summary": _summary(cls),
        "description_text": description_text,
        "description_html": description_html,
        "groups": groups,
        "defaults": defaults,
        "formats": box.formats.getFormats(),
        "preview3d": name in THREE_D_GENERATORS,
        "upstream": UPSTREAM,
        "docs": DOCS,
    }


@lru_cache(maxsize=1)
def get_catalog() -> dict[str, Any]:
    grouped: dict[str, list[dict[str, Any]]] = {name: [] for name in GROUP_ORDER}
    for name, cls in sorted(GENERATORS.items(), key=lambda item: item[0].lower()):
        group = getattr(cls, "ui_group", "Misc")
        if group not in grouped:
            grouped.setdefault(group, [])
        grouped[group].append(
            {
                "name": name,
                "title": _prettify(name),
                "group": group,
                "summary": _summary(cls),
            }
        )

    groups = []
    for name in GROUP_ORDER:
        items = grouped.get(name, [])
        if not items:
            continue
        meta = GROUP_META.get(name)
        groups.append(
            {
                "name": name,
                "title": getattr(meta, "title", name),
                "description": getattr(meta, "description", ""),
                "count": len(items),
                "generators": items,
            }
        )

    return {
        "count": len(GENERATORS),
        "groups": groups,
        "groups_count": len(groups),
        "upstream": UPSTREAM,
        "docs": DOCS,
    }


def supported_formats(name: str) -> list[str]:
    cls = GENERATORS.get(name)
    if cls is None:
        raise NotFound(f"Unknown generator: {name}")
    return cls().formats.getFormats()


class _LRU:
    def __init__(self, max_entries: int = 64, max_bytes: int = 3_000_000):
        self.max_entries = max_entries
        self.max_bytes = max_bytes
        self.entries: OrderedDict[tuple[Any, ...], bytes] = OrderedDict()
        self.size = 0
        self.lock = threading.Lock()

    def get(self, key: tuple[Any, ...]) -> bytes | None:
        with self.lock:
            value = self.entries.get(key)
            if value is not None:
                self.entries.move_to_end(key)
            return value

    def put(self, key: tuple[Any, ...], value: bytes) -> None:
        if len(value) > self.max_bytes:
            return
        with self.lock:
            old = self.entries.pop(key, None)
            if old is not None:
                self.size -= len(old)
            self.entries[key] = value
            self.size += len(value)
            while len(self.entries) > self.max_entries or self.size > self.max_bytes:
                _, evicted = self.entries.popitem(last=False)
                self.size -= len(evicted)


_CACHE = _LRU()
_RENDER_SLOTS = threading.BoundedSemaphore(4)


def _clean_params(name: str, params: dict[str, Any]) -> dict[str, str]:
    schema = get_schema(name)
    allowed = {field["key"] for group in schema["groups"] for field in group["fields"]}
    clean: dict[str, str] = {}

    for key, value in params.items():
        if key not in allowed:
            raise BadRequest(f"Unknown setting: {key}")
        if value is None:
            continue
        if isinstance(value, bool):
            clean[key] = "true" if value else "false"
        elif isinstance(value, (int, float)):
            clean[key] = str(value)
        else:
            clean[key] = str(value)

    return {key: value for key, value in clean.items() if value != ""}


def render(
    name: str, params: dict[str, Any], fmt: str = "svg"
) -> tuple[bytes, bool, int]:
    """Render one generator.

    Returns ``(data, from_cache, elapsed_ms)``.  Raises ``BadRequest`` for
    invalid parameters and ``NotFound`` for an unknown generator.
    """
    cls = GENERATORS.get(name)
    if cls is None:
        raise NotFound(f"Unknown generator: {name}")

    formats = cls().formats.getFormats()
    if fmt not in formats:
        available = ", ".join(formats)
        raise BadRequest(f"Unsupported format '{fmt}'. Choose one of: {available}")

    clean = _clean_params(name, params)
    cache_key = (name, fmt, tuple(sorted(clean.items())))

    cached = _CACHE.get(cache_key)
    if cached is not None:
        return cached, True, 0

    started = time.perf_counter()
    args = [f"--{key}={value}" for key, value in clean.items()]
    args.append(f"--format={fmt}")

    try:
        with _RENDER_SLOTS:
            box = cls()
            box.metadata["url"] = ""
            box.metadata["url_short"] = ""
            box.parseArgs(args)
            box.open()
            try:
                box.render()
            finally:
                data = box.close()
    except BadRequest:
        raise
    except Exception as exc:  # Boxes.py raises ValueError for impossible geometry
        raise BadRequest(str(exc) or exc.__class__.__name__) from exc

    if hasattr(data, "getvalue"):
        payload = data.getvalue()  # type: ignore[union-attr]
    elif isinstance(data, bytes):
        payload = data
    else:
        payload = bytes(data)  # type: ignore[arg-type]

    elapsed = int((time.perf_counter() - started) * 1000)
    _CACHE.put(cache_key, payload)
    return payload, False, elapsed
