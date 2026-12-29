import json
import os
import sys
import time
import traceback
import urllib.error
import urllib.request
from ai_service.tools import Tools, Problem, send

sys.stdout = sys.stderr
from ai_service.butler import HomeHubButlerRouter

tools = Tools()
router = HomeHubButlerRouter(tools, tools)


def _apply_llm_config(cfg: dict) -> dict:
    base_url = str(cfg.get("base_url") or "").strip()
    model = str(cfg.get("model") or "").strip()
    budget = int(cfg.get("thinking_budget") or 0)
    os.environ["HOME_LLM_BASE_URL"] = base_url
    if model:
        os.environ["HOME_LLM_MODEL"] = model
    elif "HOME_LLM_MODEL" in os.environ:
        del os.environ["HOME_LLM_MODEL"]
    os.environ["HOME_LLM_THINKING_BUDGET"] = str(max(0, min(32768, budget)))
    if "api_key" in cfg:
        key = str(cfg.get("api_key") or "").strip()
        os.environ["HOME_LLM_API_KEY"] = key
        # Ensure explicit user config overrides any stale startup env keys.
        os.environ["DEEPSEEK_API_KEY"] = ""
        os.environ["OPENAI_API_KEY"] = ""
    return router.get_router_status()


def _test_llm_connection() -> dict:
    api_key = (
        os.environ.get("HOME_LLM_API_KEY")
        or os.environ.get("DEEPSEEK_API_KEY")
        or os.environ.get("OPENAI_API_KEY")
        or ""
    ).strip()
    base_url = os.environ.get("HOME_LLM_BASE_URL", "").strip()
    if not base_url and api_key:
        base_url = "https://api.deepseek.com"
    is_local = any(h in base_url for h in ("127.0.0.1", "localhost", "::1"))
    if not base_url or (not api_key and not is_local):
        return {"ok": False, "error": "尚未配置接口地址或 API Key", "latency_ms": 0}
    model = os.environ.get("HOME_LLM_MODEL", "deepseek-chat").strip() or "deepseek-chat"
    payload = {
        "model": model,
        "messages": [{"role": "user", "content": "回复 ok"}],
        "max_tokens": 16,
        "temperature": 0,
    }
    t0 = time.perf_counter()
    req = urllib.request.Request(
        base_url.rstrip("/") + "/chat/completions",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key or 'ollama'}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=15.0) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        ms = round((time.perf_counter() - t0) * 1000, 1)
        msg = (raw.get("choices") or [{}])[0].get("message") or {}
        reply = str(msg.get("content") or "").strip()[:80]
        return {"ok": True, "latency_ms": ms, "model": raw.get("model") or model, "reply": reply or "ok"}
    except urllib.error.HTTPError as exc:
        ms = round((time.perf_counter() - t0) * 1000, 1)
        detail = ""
        try:
            detail = exc.read().decode("utf-8", errors="ignore")[:240]
        except Exception:
            pass
        return {"ok": False, "latency_ms": ms, "model": model, "error": f"HTTP {exc.code}: {detail or exc.reason}"}
    except Exception as exc:
        ms = round((time.perf_counter() - t0) * 1000, 1)
        return {"ok": False, "latency_ms": ms, "model": model, "error": str(exc)[:240]}


def _list_llm_models(cfg: dict | None = None) -> dict:
    cfg = cfg or {}
    base_url = str(cfg.get("base_url") or os.environ.get("HOME_LLM_BASE_URL") or "").strip()
    api_key = str(
        cfg.get("api_key")
        or os.environ.get("HOME_LLM_API_KEY")
        or os.environ.get("DEEPSEEK_API_KEY")
        or os.environ.get("OPENAI_API_KEY")
        or ""
    ).strip()
    if not base_url and api_key:
        base_url = "https://api.deepseek.com"
    is_local = any(h in base_url for h in ("127.0.0.1", "localhost", "::1"))
    if not base_url or (not api_key and not is_local):
        return {"ok": False, "models": [], "error": "请先填写接口地址或 API Key"}
    root = base_url.rstrip("/")
    headers = {"Accept": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    # Try OpenAI-compatible /models first; fallback to Ollama /api/tags if local
    candidates = [root + "/models"]
    if is_local and root.endswith("/v1"):
        candidates.append(root[:-3] + "/api/tags")
    last_err = ""
    for url in candidates:
        req = urllib.request.Request(url, headers=headers, method="GET")
        try:
            with urllib.request.urlopen(req, timeout=12.0) as resp:
                raw = json.loads(resp.read().decode("utf-8"))
            names: list[str] = []
            if isinstance(raw, dict):
                if isinstance(raw.get("data"), list):
                    for item in raw["data"]:
                        if isinstance(item, dict) and item.get("id"):
                            names.append(str(item["id"]))
                elif isinstance(raw.get("models"), list):
                    for item in raw["models"]:
                        if isinstance(item, dict):
                            nm = item.get("id") or item.get("name")
                            if nm:
                                names.append(str(nm))
            elif isinstance(raw, list):
                for item in raw:
                    if isinstance(item, dict) and (item.get("id") or item.get("name")):
                        names.append(str(item.get("id") or item.get("name")))
                    elif isinstance(item, str):
                        names.append(item)
            uniq = sorted(set(n.strip() for n in names if n.strip()))
            return {"ok": True, "models": uniq}
        except urllib.error.HTTPError as exc:
            detail = ""
            try:
                detail = exc.read().decode("utf-8", errors="ignore")[:180]
            except Exception:
                pass
            last_err = f"HTTP {exc.code}: {detail or exc.reason}"
        except Exception as exc:
            last_err = str(exc)[:180]
    return {"ok": False, "models": [], "error": last_err or "拉取失败"}


for line in sys.stdin:
    try:
        req = json.loads(line)
        if req.get("status"):
            send(value=router.get_router_status())
        elif "set_llm_config" in req:
            send(value=_apply_llm_config(req["set_llm_config"] or {}))
        elif "list_llm_models" in req:
            send(value=_list_llm_models(req.get("list_llm_models") or {}))
        elif req.get("test_llm"):
            send(value=_test_llm_connection())
        else:
            tools.model = req["model"]
            send(value=router.handle_chat(req["key"], tools.model, req["body"], req["role"], req["session"]))
    except Problem as exc:
        send(error=str(exc), status=exc.status)
    except Exception as exc:
        traceback.print_exc()
        send(error=str(exc), status=500)
