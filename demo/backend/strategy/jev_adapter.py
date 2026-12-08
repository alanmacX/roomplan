"""Next-Stage JEV (Joint Embedding / Edge-Vision-Control) Model Adapter & Routing Policy.

Stage Status: NEXT_STAGE_RESERVED
- Current production stage uses deterministic symbolic/slot rules when LLM is offline,
  and delegates multi-step / semantic / visual reasoning to DeepSeek `HomeAgentHarness`
  when an LLM API key is configured.
- Next stage will plug in an edge JEV model implementing `IJEVModelProvider` and route
  across (jev_online, llm_online, vlm_online) via `IntelligentRouterPolicy`.
"""
from __future__ import annotations

from dataclasses import dataclass, field
import os
from typing import Any, Callable, Protocol


@dataclass
class JEVPerceptionInput:
    """Normalized multimodal + spatial input contract reserved for the JEV model."""
    text: str
    room_id: str | None = None
    actor_id: str | None = None
    camera_b64: str | None = None
    camera_room: str | None = None
    env_snapshot: dict[str, Any] = field(default_factory=dict)
    members_state: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class JEVIntentResult:
    """Structured action/scene prediction contract returned by a JEV provider."""
    handled: bool
    confidence: float = 0.0
    intent_type: str = "noop"
    actions: list[dict[str, Any]] = field(default_factory=list)
    scene_mode: str | None = None
    reply: str = ""
    risk_level: str = "normal"
    stage: str = "next_stage_reserved"


class IJEVModelProvider(Protocol):
    """Interface reserved for next-stage JEV edge/cloud inference backends."""

    def is_online(self) -> bool: ...

    def predict(self, req: JEVPerceptionInput) -> JEVIntentResult: ...


class StubJEVModelProvider:
    """No-op placeholder keeping JEV offline in the current stage (`next_stage_reserved`)."""

    stage = "next_stage_reserved"

    def __init__(self, endpoint: str | None = None):
        self.endpoint = (endpoint if endpoint is not None else os.getenv("HOME_JEV_ENDPOINT", "")).strip()

    def is_online(self) -> bool:
        # Reserved for next stage; explicitly kept False until JEV weights/endpoint are enabled.
        return False

    def predict(self, req: JEVPerceptionInput) -> JEVIntentResult:
        return JEVIntentResult(
            handled=False,
            confidence=0.0,
            intent_type="unimplemented_next_stage",
            reply="JEV 模型接口已预留（下一阶段接入），当前由规则/大模型调度引擎处理。",
            stage=self.stage,
        )


class IntelligentRouterPolicy:
    """Routes requests across symbolic rules, LLM Harness, and next-stage JEV based on online flags."""

    def __init__(
        self,
        jev_provider: IJEVModelProvider,
        llm_available_fn: Callable[[], bool],
        vlm_available_fn: Callable[[], bool] | None = None,
    ):
        self.jev_provider = jev_provider
        self.llm_available_fn = llm_available_fn
        self.vlm_available_fn = vlm_available_fn or (lambda: False)

    def choose_route(self, has_camera: bool = False) -> str:
        jev_on = bool(self.jev_provider.is_online())
        llm_on = bool(self.llm_available_fn())
        if jev_on and llm_on:
            return "jev_llm_hybrid"
        if jev_on:
            return "jev_edge"
        if llm_on:
            return "llm_harness"
        return "symbolic_rules"

    def get_status(self) -> dict[str, Any]:
        jev_on = bool(self.jev_provider.is_online())
        llm_on = bool(self.llm_available_fn())
        vlm_on = bool(self.vlm_available_fn())
        return {
            "jev_online": jev_on,
            "llm_online": llm_on,
            "vlm_online": vlm_on,
            "active_route": self.choose_route(),
            "stage": "next_stage_reserved",
            "available_modes": [
                "symbolic_rules",
                "llm_harness",
                "jev_edge(reserved)",
                "jev_llm_hybrid(reserved)",
            ],
        }
