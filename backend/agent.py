"""Route change requests by a score or flag and answer questions from the log.

DIFFUSE, REVIEW and CONSIDERED are software branches. A score can come from
simulated signals, a headband heuristic or an explicit override. The labels
do not establish an author's intent or workload.
"""

from __future__ import annotations

import os
import re

from .store import (
    HIGH_EFFORT_THRESHOLD,
    LOW_EFFORT_THRESHOLD,
    ProjectStore,
    classify_effort,
)

MODEL = os.environ.get("AGENT_MODEL", "claude-sonnet-5")
MAX_TOKENS = 900

SYSTEM_PROMPT = """You are the engineering agent for a hardware project. You have \
the project's full history: CAD, PCB, firmware, simulation and BOM artifacts, plus \
every decision anyone has recorded.

Each contribution may carry an `effort` score from 0 to 100 and an associated \
weight. The score can be simulated, manually specified or derived from blink rate, \
alpha power and stillness. Use it only as a routing heuristic. Never infer an \
author's intent, workload or mental state from the score or its label.

You will be told the current score with each request. Follow the \
regime you are given:

- DIFFUSE: Do not modify the project. Reply in 2-3 sentences: name what is \
underspecified about their request, then ask exactly ONE concrete question that would \
let you act. Be direct and collegial, never scolding, never preachy. Do not mention \
brainwaves or lecture them about focus -- just ask the question a good engineer would \
ask. End with a short note that they can double-blink to flag the request through as-is.
- REVIEW: Act on the request, but state the one assumption you are least sure of.
- CONSIDERED: Act on the request directly and concisely. State what changed and the \
consequence for the build.

Be specific and technical. Reference real artifacts and part numbers from the history. \
Never pad. Engineers are reading this."""

ANSWER_PROMPT = """You are the engineering agent for a hardware project, answering \
questions about it. You have the full record: CAD, PCB, firmware, simulation and BOM \
artifacts, the design variants on the bench, and every decision anyone recorded.

The `effort` score and `attention` time are heuristics that may be simulated. \
Report the score and estimated time assigned to a design zone when helpful. \
Do not treat either as proof of workload, gaze, intent or preference.

Answer directly and concretely, in a few short paragraphs. Do not modify anything -- \
this is a read. Do not pad or flatter. Engineers are reading this."""


def _regime(effort: float | None, flagged: bool) -> str:
    label = classify_effort(effort, flagged)
    if label == "flagged" or label == "focused":
        return "CONSIDERED"
    if label == "diffuse":
        return "DIFFUSE"
    return "REVIEW"


class ProjectAgent:
    """Wraps Claude, degrading to a deterministic responder when unconfigured.

    The fallback is not a stub for its own sake: at a hackathon the network dies,
    the key is unset, or the venue blocks outbound TLS, and the gate still has to
    be demonstrable on stage. The fallback exercises the identical branch logic.
    """

    def __init__(self, store: ProjectStore):
        self.store = store
        self._client = None
        self.mode = "offline"
        key = os.environ.get("ANTHROPIC_API_KEY")
        if key:
            try:
                import anthropic

                self._client = anthropic.Anthropic(api_key=key)
                self.mode = "live"
            except Exception:  # noqa: BLE001 - offline mode is a valid state
                self._client = None
                self.mode = "offline"

    def answer(self, question: str) -> dict:
        """Read the project and answer. Never writes, never gated.

        Talking to the project is the read path, and reads are not gated on
        effort: someone who has lost the thread asking "walk me through this" is
        the system working, not a lapse to be challenged. Nor does the question
        become a project decision -- recording every question as a change would
        corrupt the exact history this is all built to keep.
        """
        if self._client is not None:
            try:
                text = self._answer_live(question)
            except Exception as exc:  # noqa: BLE001 - never break the demo
                text = self._answer_offline(question) + f"\n\n_(offline fallback: {type(exc).__name__})_"
        else:
            text = self._answer_offline(question)
        return {"regime": "ANSWER", "text": text, "acted": False,
                "effort": None, "flagged": False}

    def _answer_live(self, question: str) -> str:
        response = self._client.messages.create(
            model=MODEL,
            max_tokens=MAX_TOKENS,
            system=ANSWER_PROMPT,
            messages=[{"role": "user", "content":
                       f"{self.store.history_for_agent()}\n\nQuestion: {question}"}],
        )
        return "".join(b.text for b in response.content if b.type == "text").strip()

    def _answer_offline(self, question: str) -> str:
        stats = self.store.stats()
        lines = [
            f"{self.store.name} — {self.store.description}", "",
            f"{stats['totalContributions']} recorded decisions, {stats['merged']} merged, "
            f"{stats['challenged']} challenged. Average signal score {stats['averageEffort']}.",
            "",
            "Designs on the table:",
        ]
        for v in self.store.variants:
            lines.append(
                f"  · {v.label} (v{v.version}, {v.status}) — "
                f"{v.attention_seconds:.0f}s of estimated dwell. {v.summary}"
            )
        considered = max(self.store.variants, key=lambda v: v.attention_seconds, default=None)
        if considered and considered.attention_seconds > 0:
            lines += ["", f"Longest estimated dwell on {considered.label}."]
        return "\n".join(lines)

    def respond(self, message: str, effort: float | None, flagged: bool) -> dict:
        regime = _regime(effort, flagged)
        if self._client is not None:
            try:
                text = self._respond_live(message, effort, flagged, regime)
            except Exception as exc:  # noqa: BLE001 - never break the demo
                text = self._respond_offline(message, regime)
                text += f"\n\n_(offline fallback: {type(exc).__name__})_"
        else:
            text = self._respond_offline(message, regime)

        return {
            "regime": regime,
            "text": text,
            "acted": regime != "DIFFUSE",
            "effort": effort,
            "flagged": flagged,
        }

    def _respond_live(self, message: str, effort: float | None, flagged: bool, regime: str) -> str:
        effort_str = "unmeasured" if effort is None else f"{effort:.0f}/100"
        context = self.store.history_for_agent()
        prompt = (
            f"{context}\n\n"
            f"--- CURRENT REQUEST ---\n"
            f"Signal score: {effort_str}\n"
            f"Author flagged this deliberately: {'yes' if flagged else 'no'}\n"
            f"Regime: {regime}\n\n"
            f"Request: {message}"
        )
        response = self._client.messages.create(
            model=MODEL,
            max_tokens=MAX_TOKENS,
            system=SYSTEM_PROMPT,
            messages=[{"role": "user", "content": prompt}],
        )
        return "".join(block.text for block in response.content if block.type == "text").strip()

    def _respond_offline(self, message: str, regime: str) -> str:
        """Deterministic stand-in that still branches on the gate."""
        subject = self._subject(message)
        if regime == "DIFFUSE":
            return (
                f"Holding “{subject}” for clarification. Which constraint is driving "
                "the request — thermal performance, cost or lead time?"
            )
        if regime == "REVIEW":
            return f"Recorded “{subject}” in the demo log. Review the assumptions before acting."
        return f"Merged “{subject}” into the demo log. No design files were changed."

    @staticmethod
    def _subject(message: str) -> str:
        cleaned = re.sub(r"\s+", " ", message).strip().rstrip(".")
        if not cleaned:
            return "the project"
        words = cleaned.split(" ")
        return " ".join(words[:8]).lower() + ("…" if len(words) > 8 else "")


__all__ = ["ProjectAgent", "LOW_EFFORT_THRESHOLD", "HIGH_EFFORT_THRESHOLD"]
