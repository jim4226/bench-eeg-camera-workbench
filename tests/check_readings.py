"""Check the sightline demo with `node tests/pages.cjs --compare-python`."""
import ast
import json
from pathlib import Path
import sys

from backend.eeg.attention import AttentionReading, LateralAttention


def target_threshold():
    # Read the constant without initializing a FastAPI app, camera or EEG source.
    tree = ast.parse(Path("backend/server.py").read_text(encoding="utf-8"))
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(
            isinstance(target, ast.Name) and target.id == "MIN_TARGET_CONFIDENCE"
            for target in node.targets
        ):
            return ast.literal_eval(node.value)
    raise AssertionError("Missing MIN_TARGET_CONFIDENCE")


def check(rows):
    desk = LateralAttention({"A": 0.7, "B": -0.7})
    threshold = target_threshold()
    seen = set()
    for position, dwell, *actual in rows:
        seen.add((position, dwell))
        zone, distance = desk._nearest_zone(position)
        reading = AttentionReading(
            timestamp=0, position=position, zone=zone, dwell=dwell, selected=None,
            confidence=desk._confidence(distance, dwell), heog=0, ocular_position=0,
            alpha_lateralisation=0, alpha_position=0, saccades=0,
        ).to_dict()
        confidence = reading["confidence"]
        expected = [
            f"Shell {zone}" if zone else "Tie",
            f"{confidence:.3f}",
            f"Approved {zone}" if zone and confidence > threshold else "Unresolved",
        ]
        if actual != expected:
            raise AssertionError((position, dwell, actual, expected))
    if len(seen) != 201 * 41:
        raise AssertionError(f"Only {len(seen)} distinct input pairs")
    print(f"All {len(seen)} sightline and hold-time combinations match Python")


if __name__ == "__main__":
    check(json.load(sys.stdin))
