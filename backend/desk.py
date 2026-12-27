"""Bridge to the desk camera.

`desk/desk_server.py` broadcasts what it sees on ws://localhost:8766:

    {"type": "desk_frame", "calibrated": true, "objects": [
       {"id": "obj_1", "label": "Object 1", "position": -0.58, "bbox": [...]}, ...]}

`position` is the object's normalised left-to-right placement on [-1, +1] --
the same axis `LateralAttention` reports gaze on. That is the whole join: the
camera says WHERE things are, the headband says WHICH ONE you are attending to,
and neither needs to know about the other.

A complete view establishes the initial left-to-right pairing. Each camera
then keeps the same tracker IDs through crossings, occlusions and archival.
An unresolved object is left unlabelled until it can be paired safely.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
from typing import Awaitable, Callable

DESK_WS_URL = os.environ.get("DESK_WS_URL", "ws://localhost:8766")
RECONNECT_DELAY_S = 3.0


class DeskBridge:
    """Subscribes to the desk camera and hands frames to a callback.

    `on_frame(payload)` is awaited for each frame. The latest JPEG is kept here
    so the bench can relay it to the desk view without every client opening its
    own connection to the camera process.
    """

    def __init__(self, on_frame: Callable[[dict], Awaitable[None]], url: str | None = None):
        self.url = url or DESK_WS_URL
        self.on_frame = on_frame
        self.status = "idle"
        self.calibrated = False
        self.objects: list[dict] = []
        self.hands: list[dict] = []
        self.hands_available = False
        self.last_jpeg: str | None = None
        self._task: asyncio.Task | None = None

    def start(self) -> None:
        self._task = asyncio.create_task(self._run())

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task

    async def _run(self) -> None:
        while True:
            try:
                await self._consume()
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001 - the bench outlives the camera
                self.status = f"disconnected ({type(exc).__name__})"
            await asyncio.sleep(RECONNECT_DELAY_S)

    async def _consume(self) -> None:
        import websockets

        self.status = "connecting"
        async with websockets.connect(self.url, open_timeout=5, max_size=16 * 1024 * 1024) as ws:
            self.status = "connected"
            async for raw in ws:
                try:
                    payload = json.loads(raw)
                except json.JSONDecodeError:
                    continue
                if payload.get("type") != "desk_frame":
                    continue
                self.calibrated = bool(payload.get("calibrated"))
                self.objects = payload.get("objects") or []
                self.hands = payload.get("hands") or []
                self.hands_available = bool(payload.get("handsAvailable"))
                self.last_jpeg = payload.get("jpeg")
                await self.on_frame(payload)


class DeskBindings:
    """Associate tracker IDs with *all* original slots before excluding archives.

    The tracker preserves IDs during short occlusions. A newly seen object
    can inherit a missing slot only in a complete, unambiguous frame. A new
    calibration or a camera switch starts a new tracker namespace.
    """

    def __init__(self):
        self.by_object: dict[str, str] = {}
        self.origin: str | None = None

    def update(self, objects: list[dict], variants: list, origin: str = "camera") -> list[dict]:
        if origin != self.origin:
            self.by_object.clear()
            self.origin = origin

        slots = sorted(variants, key=lambda v: v.position)
        valid = [o for o in objects if o.get("id") is not None and "position" in o]
        ids = {o["id"] for o in valid}
        if len(ids) != len(valid):  # ambiguous frame, including duplicate IDs
            return [{**o, "variantId": None} for o in objects]

        retained = {key: val for key, val in self.by_object.items() if key in ids}
        if (len(valid) == len(slots) == len(objects)
                and len({o["position"] for o in valid}) == len(valid)):
            if not retained:
                ordered = sorted(valid, key=lambda o: o["position"])
                self.by_object = {o["id"]: v.id for o, v in zip(ordered, slots)}
            elif len(retained) == len(slots) - 1:
                # The remaining variant is unambiguous even after a crossing.
                missing = [v.id for v in slots if v.id not in retained.values()]
                if len(missing) == 1:
                    key = next(iter(ids - retained.keys()))
                    self.by_object = {**retained, key: missing[0]}

        live = {v.id for v in slots if v.status != "archived"}
        result = []
        for obj in objects:
            vid = self.by_object.get(obj.get("id"))
            result.append({**obj, "variantId": vid if vid in live else None})
        return result


def touched_variant(bound: list[dict], hands: list[dict]) -> str | None:
    touched = {h["touching"] for h in hands if h.get("touching") is not None}
    matches = {o["variantId"] for o in bound if o.get("id") in touched}
    return matches.pop() if len(matches) == 1 else None


def handled_variant(objects: list[dict], hands: list[dict], variants: list) -> str | None:
    """Resolve one complete frame. Streaming callers should retain DeskBindings."""
    return touched_variant(DeskBindings().update(objects, variants), hands)


def bind_objects_to_variants(objects: list[dict], variants: list) -> dict[str, float]:
    """Preview a frame against configured slots, including the archived slots."""
    bound = DeskBindings().update(objects, variants)
    zones = {v.id: v.position for v in variants if v.status != "archived"}
    zones.update({o["variantId"]: float(o["position"]) for o in bound if o["variantId"]})
    return zones
