"""No EEG, cameras, socket server or API account required."""
import asyncio
import os

import pytest
from fastapi.testclient import TestClient

os.environ.pop("ANTHROPIC_API_KEY", None)
os.environ["EEG_SOURCE"] = "sim"

from backend import server
from backend.agent import ProjectAgent
from backend.desk import DeskBindings, bind_objects_to_variants, handled_variant, touched_variant
from backend.eeg.attention import LateralAttention
from backend.store import ProjectStore

A = {"id": "left", "position": -0.8}
B = {"id": "right", "position": 0.8}


@pytest.fixture()
def bench(monkeypatch):
    store = ProjectStore()
    events = []

    async def capture(event):
        events.append(event)

    monkeypatch.setattr(server, "store", store)
    monkeypatch.setattr(server, "agent", ProjectAgent(store))
    monkeypatch.setattr(server, "_broadcast", capture)
    monkeypatch.setattr(server, "attention", LateralAttention(store.zones()))
    monkeypatch.setattr(server, "_bindings", DeskBindings())
    monkeypatch.setattr(server, "_last_desk_ts", 0.)
    monkeypatch.setattr(server, "_state", {"lastFlag": None, "effort": None,
                                         "attention": {"zone": store.variants[1].id, "confidence": 1}})
    return store, events


@pytest.mark.parametrize("score,flag,regime,status", [
    (None, False, "DIFFUSE", "challenged"),
    (0, False, "DIFFUSE", "challenged"),
    (34.99, False, "DIFFUSE", "challenged"),
    (35, False, "REVIEW", "proposed"),
    (50, False, "REVIEW", "proposed"),
    (64.99, False, "REVIEW", "proposed"),
    (65, False, "CONSIDERED", "merged"),
    (None, True, "CONSIDERED", "merged"),
    (5, True, "CONSIDERED", "merged"),
])
def test_post_change(bench, score, flag, regime, status):
    store, events = bench
    # Do not enter the hardware lifespan. Exercise the actual ASGI endpoint.
    client = TestClient(server.app)
    result = client.post("/api/agent", json={"message": "Change the cover",
                                             "override_effort": score, "flagged": flag})
    assert result.status_code == 200
    data = result.json()
    assert data["agent"]["regime"] == regime
    assert data["agent"]["acted"] is (status == "merged")
    assert data["contribution"]["status"] == status == store.contributions[-1].status
    assert store.to_dict()["stats"][status] == 1
    assert events[-1]["contribution"]["status"] == status
    if score is None and not flag:
        assert data["contribution"]["label"] == "unknown"


@pytest.mark.parametrize("vote", ["approve", "reject"])
@pytest.mark.parametrize("score,status", [
    (None, "challenged"), (34, "challenged"), (35, "proposed"),
    (50, "proposed"), (64.99, "proposed"), (65, "merged"),
])
def test_gesture_agrees_with_decision_log(bench, score, vote, status):
    store, events = bench
    server._state["effort"] = {"effort": score}
    asyncio.run(server._on_vote(vote, {"confidence": .96}))
    event = events[-1]
    assert event["status"] == status == store.contributions[-1].status
    assert event["binding"] is event["decisive"] is (status == "merged")
    if status == "merged":
        assert store.variants[1].status == ("promoted" if vote == "approve" else "redesign")
    else:
        assert all(v.status == "candidate" for v in store.variants)
    if score is None:
        assert event["effort"] is None
        assert store.contributions[-1].label == "unknown"


def test_right_shell_does_not_move_after_archive(bench):
    store, events = bench
    left, right = store.variants
    store.promote_variant(right.id)
    assert bind_objects_to_variants([B, A], store.variants) == {right.id: .8}
    assert handled_variant([B, A], [{"touching": "left"}], store.variants) is None
    assert handled_variant([B, A], [{"touching": "right"}], store.variants) == right.id
    server._state["attention"]["zone"] = left.id
    server._state["effort"] = {"effort": 90}
    asyncio.run(server._on_vote("approve", {"confidence": 1}))
    assert events[-1]["type"] == "vote_unresolved"
    assert left.status == "archived"
    assert not store.contributions


def test_crossing_occlusion_and_archive_use_the_same_id(bench):
    store, events = bench
    left, right = store.variants

    def frame(objects):
        asyncio.run(server._ingest_desk_frame({"objects": objects, "calibrated": True,
                                              "hands": [{"touching": "right"}]}))
        return events[-1]

    assert frame([B, A])["handledVariant"] == right.id
    crossed = [{**B, "position": -.7}, {**A, "position": .7}]
    assert frame(crossed)["handledVariant"] == right.id
    assert server.attention.zones == {left.id: .7, right.id: -.7}
    assert frame([crossed[1]])["handledVariant"] is None
    assert right.id not in server.attention.zones
    server._state["effort"] = {"effort": 80}
    asyncio.run(server._on_vote("approve", {"confidence": 1}))
    assert events[-1]["type"] == "vote_unresolved"
    frame(crossed)
    _vote()
    assert events[-1]["type"] == "vote_unresolved"
    assert not store.contributions
    _focus(right, -.7)
    _vote()
    assert server.attention.zones == {right.id: -.7}
    assert [o["variantId"] for o in frame(crossed)["objects"]] == [right.id, None]
    assert frame([crossed[0]])["handledVariant"] == right.id
    assert "variantId" not in B


def test_camera_change_and_ambiguous_frames(bench):
    store, _ = bench
    left, right = store.variants
    binding = DeskBindings()
    assert binding.update([B], store.variants)[0]["variantId"] is None
    assert all(o["variantId"] is None for o in binding.update([A, A], store.variants))
    assert all(o["variantId"] is None for o in binding.update([A, {**B, "position": -.8}], store.variants))
    paired = binding.update([A, B], store.variants)
    assert touched_variant(paired, [{"touching": "right"}, {"touching": "left"}]) is None
    # A replacement track inherits the lone remaining slot.
    assert binding.update([{**A, "id": "new"}, B], store.variants)[0]["variantId"] == left.id
    assert binding.update([B], store.variants, "phone")[0]["variantId"] is None
    assert binding.update([A, B], store.variants, "phone")[1]["variantId"] == right.id


def _frame(objects, *, origin="camera", calibrated=True):
    asyncio.run(server._ingest_desk_frame({"objects": objects, "calibrated": calibrated,
                                          "origin": origin}))


def _focus(variant, position):
    server._state["attention"] = {"zone": variant.id, "confidence": .9, "position": position,
                                  "dwell": 1.5}
    server._state["effort"] = {"effort": 80}


def _vote(kind="approve"):
    asyncio.run(server._on_vote(kind, {"confidence": .95}))


@pytest.mark.parametrize("kind", ["approve", "reject"])
def test_crossing_before_next_attention_tick_requires_new_target(bench, kind):
    store, events = bench
    left, right = store.variants
    _frame([A, B])
    _focus(right, .8)
    _frame([{**B, "position": -.7}, {**A, "position": .7}])
    # The last gaze sample was on the right, but the design there changed between ticks.
    _vote(kind)
    assert events[-1]["type"] == "vote_unresolved"
    assert not store.contributions
    assert all(v.status == "candidate" for v in store.variants)
    _focus(left, .7)
    _vote(kind)
    assert events[-1]["variant"]["id"] == left.id
    assert left.status == ("promoted" if kind == "approve" else "redesign")


@pytest.mark.parametrize("change", ["loss", "camera", "distance", "tie"])
def test_incompatible_desk_frame_drops_cached_attention(bench, change):
    store, events = bench
    _frame([A, B])
    _focus(store.variants[1], .8)
    if change == "loss":
        _frame([A, B], calibrated=False)
        assert not server.attention.zones
    elif change == "camera":
        _frame([A, B], origin="phone")
    elif change == "distance":
        _frame([A, {**B, "position": .1}])
    else:
        _frame([{**A, "position": .8}, B])
    _vote()
    assert events[-1]["type"] == "vote_unresolved"
    assert not store.contributions


def test_stop_then_resume_needs_new_reading(bench, monkeypatch):
    from types import SimpleNamespace
    from backend.phone import STALE_AFTER_S

    clock = [10.]
    monkeypatch.setattr(server, "time", SimpleNamespace(
        monotonic=lambda: clock[0], time=lambda: clock[0]))
    store, events = bench
    _frame([A, B])
    _focus(store.variants[1], .8)
    clock[0] += STALE_AFTER_S
    _vote()
    assert events[-1]["type"] == "vote_unresolved"
    assert not server.attention.zones
    _frame([A, B])
    _vote()
    assert events[-1]["type"] == "vote_unresolved"
    _focus(store.variants[1], .8)
    _vote()
    assert len(store.contributions) == 1
    assert store.variants[1].status == "promoted"


def test_expiry_on_first_frame_after_gap(bench, monkeypatch):
    from backend.phone import STALE_AFTER_S

    store, events = bench
    _frame([A, B])
    _focus(store.variants[1], .8)
    monkeypatch.setattr(server, "_last_desk_ts", server._last_desk_ts - STALE_AFTER_S - 1)
    _frame([A, B])
    _vote()
    assert events[-1]["type"] == "vote_unresolved"
    assert not store.contributions


def test_jitter_preserves_a_fresh_confident_vote(bench):
    store, events = bench
    _frame([A, B])
    _focus(store.variants[1], .8)
    _frame([{**B, "position": .81}, A])
    _vote()
    assert events[-1]["type"] == "vote"
    assert store.variants[1].status == "promoted"


def test_equal_distance_does_not_pick_by_dictionary_order():
    for zones in [{"A": -.1, "B": .1}, {"B": .1, "A": -.1}]:
        reading = LateralAttention(zones).compute()
        assert reading.zone is None
        assert reading.confidence == 0
