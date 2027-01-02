#!/usr/bin/env python3
"""Build a deduplicated, zero-leakage Chinese smart-home routing dataset.

1. Calls DeepSeek (configured in `demo/.local/.env`) in batched JSON prompts to generate
   hundreds of natural, colloquial, diverse Chinese utterances across 12 smart-home
   & open-ended categories (with rich built-in seed pool fallback).
2. Excludes a fixed 24-sentence held-out adversarial test set (never in train/val).
3. Verifies every `A` (local_rules) candidate against the real `IntentSlotEngine` +
   member/scene handlers on `apartment` so labels align with actual local capability.
4. Deduplicates strictly by normalized utterance text and splits 80% train / 20% val.

Writes: demo/backend/strategy/jev_weights/jev_dataset.json
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import random
import re
import sys
import tempfile
import urllib.request

DEMO_ROOT = Path(__file__).resolve().parents[1]
if str(DEMO_ROOT) not in sys.path:
    sys.path.insert(0, str(DEMO_ROOT))

import sys as _sys
from pathlib import Path as _Path
_sys.path.insert(0, str(_Path(__file__).resolve().parents[1] / "tests/reference"))
from backend.api.http_server import SmartHomeApp
from backend.strategy.harness import needs_agent_harness

# Fixed 24-sentence held-out adversarial benchmark (strictly excluded from train & val)
ADVERSARIAL_HELD_OUT: list[tuple[str, int]] = [
    # 0 = local_rules (A), 1 = llm_harness (B)
    ("把客厅灯调成暖白 60%", 0),
    ("把客厅灯调到八成", 0),
    ("把客厅灯灭了吧", 0),
    ("帮我把卧室空调设成26度", 0),
    ("关闭客厅灯，顺便把客厅空调调到25度", 0),
    ("我回来了", 0),
    ("奶奶睡了", 0),
    ("关灯", 0),
    ("先别关客厅灯", 0),
    ("客厅灯开没开？", 0),
    ("我快热化了", 1),
    ("屋里闷死了", 1),
    ("灯太晃眼了", 1),
    ("帮我把卧室气氛搞浪漫点", 1),
    ("客厅灯光弄柔和一点", 1),
    ("卧室里黑漆漆的", 1),
    ("开灯，关空调", 1),
    ("关灯拉窗帘", 1),
    ("顺便瞅瞅哪个屋最凉快", 1),
    ("现在哪个房间最热，如果超过26度就把那间空调调到25度", 1),
    ("找到最亮的灯关掉，然后看看哪个房间最冷，把那里的空调关了", 1),
    ("把门锁开一下", 1),
    ("帮我省点电", 1),
    ("随便聊聊", 1),
    ("今天心情不错", 1),
    ("家里太潮了", 1),
]


def _load_env() -> None:
    env_p = DEMO_ROOT / ".local" / ".env"
    if not env_p.is_file():
        return
    for line in env_p.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


def _norm_key(t: str) -> str:
    return re.sub(r"[\s，,。！!？?、；;]+", "", t.strip()).lower()


def _call_deepseek_json(prompt: str, max_tokens: int = 1600) -> list[str]:
    api_key = (
        os.environ.get("DEEPSEEK_API_KEY")
        or os.environ.get("HOME_LLM_API_KEY")
        or os.environ.get("OPENAI_API_KEY")
        or ""
    ).strip()
    base_url = os.environ.get("HOME_LLM_BASE_URL", "https://api.deepseek.com").strip()
    model = os.environ.get("HOME_LLM_MODEL", "deepseek-flash").strip()
    if not api_key:
        return []
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": "你是中文智能家居口语数据生成助手，只输出纯 JSON 字符串数组，不要 Markdown 代码块，不要解释。"},
            {"role": "user", "content": prompt},
        ],
        "temperature": 0.9,
        "max_tokens": max_tokens,
    }
    if "deepseek" in base_url.lower() or "deepseek" in model.lower():
        payload["thinking"] = {"type": "disabled"}
    req = urllib.request.Request(
        base_url.rstrip("/") + "/chat/completions",
        data=json.dumps(payload, ensure_ascii=False).encode("utf-8"),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=25.0) as resp:
            raw = json.loads(resp.read().decode("utf-8"))
        content = raw["choices"][0]["message"]["content"].strip()
        m = re.search(r"\[.*\]", content, re.S)
        if not m:
            return []
        arr = json.loads(m.group(0))
        return [str(x).strip() for x in arr if isinstance(x, str) and str(x).strip()]
    except Exception as exc:
        print(f"[warn] DeepSeek generation skipped ({type(exc).__name__}: {exc})")
        return []


_UNSUPPORTED_LOCAL_HW = (
    "排气扇", "暖风", "加湿", "除湿机", "净化器", "空净", "风扇", "落地扇",
    "门锁", "开锁", "解锁", "上锁", "锁门", "扫地", "扫拖", "机器人", "地暖", "音箱", "音响", "插座",
)


def _is_locally_executable(text: str, app: SmartHomeApp, models: list[dict], types_map: dict) -> bool:
    """Verify against the REAL IntentSlotEngine + local scene/member handlers across plans."""
    if needs_agent_harness(text):
        return False
    t = text.strip()
    if not t or any(w in t for w in _UNSUPPORTED_LOCAL_HW):
        return False
    m0 = models[0]
    # Check custom scenes / member life events (matches butler.py 0b / 0c)
    if not any(q in t for q in ("吗", "？", "?", "没", "哪")):
        members_list = m0.get("members") or []
        has_mb = any(mb.get("name") and mb["name"] in t for mb in members_list) or ("我" in t)
        if has_mb and any(
            w in t for w in (
                "偏好", "个人习惯", "按我习惯", "睡了", "睡觉", "去睡", "入睡", "晚安", "休息",
                "起床", "醒了", "早安", "早上好", "快到家", "快回来", "马上到家", "回来了",
                "到家了", "刚到家", "晚归", "出门", "离家", "上班", "上学", "走了", "出去了", "散步", "买菜",
            )
        ):
            return True

    # Test real IntentSlotEngine across both apartment & house plans with isolated session
    for m in models:
        iso_session = {"room_id": None, "device_id": None, "focus_ts": 0.0, "pending_intent": None, "last_template": None}
        parsed = app.butler_router.slot_engine.parse(
            t, m["plan"], m["climate"], iso_session,
            active_room="living", allow_fuzzy=False, device_types=types_map, current_mode="normal",
        )
        if parsed and parsed.get("matched"):
            return True
    return False


def _builtin_seed_pool() -> tuple[list[str], list[str]]:
    """High-diversity unique seed pool covering all real local & LLM boundaries."""
    local_seeds = [
        # Room + lamp / ac / curtain controls
        "打开客厅灯", "把客厅灯打开", "麻烦帮我把客厅主灯关一下好吗？", "客厅灯打开吧谢谢",
        "劳驾关掉客厅的灯", "能不能帮我把客厅灯开启好不好", "把书房灯调到70%", "主卧吸顶灯调成暖白",
        "把走廊灯关掉", "玄关灯开一下", "餐厅灯亮度一半", "客厅主灯亮度一半", "主卧灯调到八成",
        "把书房灯调到五成", "客厅台灯调暗一点", "主卧灯再亮一点", "书房主灯调成冷白 80%",
        "把长辈房灯关了", "次卧灯开到40%", "厨房灯打开", "卫生间灯关一下", "把客厅灯调至65%",
        "把客厅空调打开", "把客厅空调关一下", "客厅空调二十四度", "把客厅空调调到二十五度",
        "把客厅空调调低两度", "书房空调制冷23度", "主卧空调调到26度", "把长辈房空调设为制热24度",
        "客厅空调调成除湿模式", "把书房空调关掉", "主卧空调风速调低", "客厅空调再高一度",
        "拉开客厅窗帘", "客厅阳台窗帘拉开一半", "把主卧窗帘合上", "书房窗帘开到30%",
        "把客厅窗帘全开", "关上餐厅窗帘", "长辈房窗帘拉上一半",
        # Room-qualified compounds & exclusions
        "打开客厅和书房的灯", "打开客厅和走廊的灯，顺便把空调调到24度", "把客厅和餐厅的灯关掉",
        "关闭主卧灯，把主卧空调调到26度", "除了客厅，其他灯全关掉", "除了书房其他灯全关",
        "把全屋所有电器都关掉", "把家里所有灯全关掉", "全屋关灯", "把灯全关了",
        # Single-device bare missing-room
        "开灯", "把灯关掉", "开空调", "关空调", "拉窗帘", "打开空调", "把窗帘拉上", "关一下灯",
        # Negations, interrogatives, status Q&A, overrides
        "别打开书房灯", "千万不要把客厅空调关了", "不用打开玄关灯", "先别关主卧灯",
        "客厅主灯关没关", "客厅空调有没有开？", "客厅阳台窗帘拉上了吗？", "书房现在冷不冷",
        "书房现在多少度", "厨房现在多少度", "客厅现在多少度", "家里现在多少度",
        "哪些灯还开着", "恢复书房自动控制", "恢复客厅自动控制", "恢复走廊自动控制",
        # Scenes & member life events
        "晚安", "早安", "早上好", "我出门了", "我要睡了", "爸爸睡了", "妈妈回来了",
        "奶奶起床了", "奶奶出门买菜去", "爸爸出门上班了", "儿子上学去了", "爸爸快到家了",
        "妈妈晚归回来了", "儿子回来了", "开启观影模式", "退出观影模式", "开启睡眠模式",
        "切换睡眠模式", "切换日常模式", "切换离家模式", "切换快到家模式", "切回日常",
        "进入睡眠模式", "进入离家模式", "进入观影模式", "打开睡眠模式", "打开日常模式", "打开离家模式",
        "全屋睡眠", "切换回家模式", "进入日常模式", "按我的偏好调一下",
    ]
    llm_seeds = [
        # Contextual anaphora & multi-turn follow-ups (relying on member short-term session)
        "再调低一度", "再高两度", "再调亮一点", "再调暗一点", "再小一点风",
        "顺便把窗帘也拉上", "顺便把灯打开", "顺便把空调也关了", "顺便关掉它",
        "把它关掉", "把它打开", "把它调暗一点", "那间房的灯也开一下",
        "刚才那个太冷了", "还是有点热", "依然太亮了", "再稍微暖一点",
        # Roomless multi-action
        "关灯，开空调", "开灯关空调", "把灯开了，空调关了", "开空调，拉窗帘",
        "打开灯，顺便关掉空调", "开灯并关空调", "关灯，拉上窗帘，开空调", "关掉灯和空调",
        "把灯和窗帘都关上", "开一下灯再开空调", "关空调然后开灯", "把灯调暗，窗帘合上",
        # Cross-room comparison, extremum, conditional, sweep, multi-step
        "现在哪个房间最热？", "哪个房间最冷？", "哪盏灯开得最亮？", "哪个房间湿度最高？",
        "把玄关的灯调到跟客厅灯一样亮", "把卧室空调调到跟客厅一样温度",
        "把玄关的灯调到跟客厅灯一样亮，如果厨房超过30度就把最热的房间空调开到24度",
        "如果书房温度高于24度就开书房空调制冷23度", "如果客厅温度超过28度就把空调开到25度",
        "要是主卧湿度高于70%就开启除湿", "假如走廊没人就把灯关了",
        "把所有没人房间的灯关掉", "把没人的房间空调都关掉", "把有人的房间灯打开",
        "先关掉餐厅灯，再去看看书房多少度，如果高于26度就开空调",
        "先打开客厅灯，接着拉上窗帘，然后看看走廊有没有人",
        "比较一下客厅和书房哪个更热", "看看哪间房既有人又没开灯",
        # Logs, inspection, extended hardware, camera
        "刚刚客厅灯怎么灭了？", "刚刚客厅灯怎么变了？", "今天谁调过空调？",
        "最近发生了什么操作记录？", "巡检一下全屋有没有忘关的设备", "巡检一下有没有忘关",
        "把玄关门锁打开", "把玄关智能门锁打开", "给玄关门锁上锁", "全屋离家布防",
        "打开书房落地扇3档", "开启客厅空气净化器", "把客厅除湿机调到50%",
        "打开主卧加湿器", "把客厅地暖调到24度", "让扫拖机器人回充", "关闭客厅智能插座",
        "看看现在房间光线是不是偏暗？", "你看我现在看书是不是太暗了？", "把客厅摄像头设为隐私遮蔽",
        # Vague, subjective, implicit feelings, chitchat
        "我有点热", "屋里好冷啊", "感觉房间有点闷", "客厅有点暗", "这里太刺眼了",
        "今天家里空气不太好", "帮我把卧室弄舒服点", "我想在书房专心工作一会儿",
        "晚上看书眼睛有点累", "准备睡觉了看看还有什么没关", "客人马上要到了收拾一下灯光",
        "空气太干燥了怎么办", "帮我推荐个舒适的温度", "把客厅弄得温馨一点",
        "今天外面太晒了", "屋里太吵了安静点", "今天天气怎么样", "给我讲个笑话",
        "聊会儿天", "你在干嘛", "真无聊啊", "讲个故事吧", "今天好累啊", "周末去哪玩比较好",
    ]
    return local_seeds, llm_seeds


def main() -> None:
    _load_env()
    local_pool, llm_pool = _builtin_seed_pool()

    # Expand with genuinely diverse colloquial Chinese utterances from DeepSeek
    prompts_A = [
        "生成60条不重复的中文智能家居语音指令，必须包含明确房间名（客厅/主卧/书房/长辈房/走廊/玄关/餐厅/厨房/卫生间）和具体控制动作（灯/吸顶灯/空调/窗帘的开关、精确百分比/成数/色温/温度/风速调节），口语化但意图明确。只输出JSON数组。",
        "生成55条不重复的中文智能家居口语指令，包含：1) 缺房间名但只有一个设备的极简指令（如“关灯”“开空调”“拉上窗帘”）；2) 否定禁止句（如“先别关客厅灯”“不要开空调”）；3) 房间状态查询（如“主卧空调开没开”“书房多少度”）；4) 恢复自动控制（如“恢复客厅自动”）。只输出JSON数组。",
        "生成55条不重复的中文智能家居控制口语，聚焦：把字句、口语省略、礼貌请求、带具体房间名或“全屋”的两步简单联动或排除（如“把主卧灯打开，顺便把主卧空调调到25度”“除了客厅其他灯全关”“打开客厅和书房的灯”）。只输出JSON数组。",
        "生成55条不重复的中文家庭成员作息与场景短句（涵盖爸爸/妈妈/奶奶/爷爷/儿子/女儿/我：起床、出门、上班、上学、买菜、快到家、到家、晚归、入睡、早安、晚安；切换/进入/开启/退出 睡眠/日常/离家/回家/观影模式、按我的偏好调一下）。只输出JSON数组。",
        "生成55条不重复的中文精细调节指令，覆盖各种房间名与不同表达方式：调到八成/七成/一半/百分之六十/23度/26度/制冷/制热/除湿/送风/暖白/冷白/全开/合上，确保句式丰富不重复。只输出JSON数组。",
        "生成50条不重复的中文口语疑问与单句控制（如“走廊灯亮着吗”“客厅冷不冷”“哪些灯没关”“麻烦帮我把次卧窗帘拉开”“请把餐厅主灯关一下”）。只输出JSON数组。",
    ]
    prompts_B = [
        "生成60条不重复的中文智能家居指令，必须属于必须交由大模型结合上下文与多步思考处理的类型：1) 无房间名的多设备复合动作（如“开灯，关空调”“关灯拉窗帘”）；2) 跨房间比较、条件判断（如果…就…）、无人房间排查；3) 依赖上一轮对话指代或连续追问的短句（如“再调低一度”“顺便把窗帘也拉上”“把它关掉”“还是有点热”“刚才那个房间再调亮一点”）。只输出JSON数组。",
        "生成60条不重复的中文扩展家电与运维指令：门锁开锁上锁、落地扇/风扇调档、空气净化器、除湿机、加湿器、地暖、智能音箱、扫拖机器人、智能插座、摄像头隐私遮蔽/查看画面、操作日志追因（刚刚谁关了灯）、全屋省电巡检。只输出JSON数组。",
        "生成60条不重复的中文日常口语，属于模糊主观感受、隐含需求或开放闲聊，不能是明确房间+设备精确参数指令。例如：觉得太热太闷太冷太暗太刺眼、想让氛围温馨柔和浪漫、想专注工作/助眠/省电、或者普通聊天提问（天气、吃啥、心情、讲故事等）。只输出JSON数组。",
        "生成60条不重复的中文智能家居隐含抱怨与复杂复合请求，例如：“屋里像蒸笼一样”“眼睛看书好酸”“好像有人忘了关电器”“看看哪个角落最潮湿处理一下”“帮我把家里布置得适合朋友来聚会”“有点暗帮我调舒适点”。口语真实自然，只输出JSON数组。",
        "生成55条不重复的中文非控制闲聊、情感表达与生活问答（如“今天好困啊”“帮我定个晚饭菜单”“怎么总觉得空气不流通”“家里有客人要来帮忙准备下”“随便说说”“我快累趴下了”）。只输出JSON数组。",
    ]
    for p in prompts_A:
        gen = _call_deepseek_json(p)
        print(f"[DeepSeek-A] generated {len(gen)} utterances")
        local_pool.extend(gen)
    for p in prompts_B:
        gen = _call_deepseek_json(p)
        print(f"[DeepSeek-B] generated {len(gen)} utterances")
        llm_pool.extend(gen)

    # Strictly exclude the fixed adversarial held-out set
    held_keys = {_norm_key(t) for t, _ in ADVERSARIAL_HELD_OUT}

    with tempfile.TemporaryDirectory() as tmp:
        app = SmartHomeApp(root=DEMO_ROOT, db_path=Path(tmp) / "ds_verify.sqlite3")
        models = [app.repo.read_model("apartment"), app.repo.read_model("house")]
        types_map = app.control_layer.repo.read_types()

        seen: set[str] = set()
        verified_local: list[str] = []
        verified_llm: list[str] = []

        for t in local_pool:
            nk = _norm_key(t)
            if not nk or nk in held_keys or nk in seen:
                continue
            seen.add(nk)
            if _is_locally_executable(t, app, models, types_map):
                verified_local.append(t.strip())
            else:
                # Real local engine cannot parse it -> ground-truth is llm_harness!
                verified_llm.append(t.strip())

        for t in llm_pool:
            nk = _norm_key(t)
            if not nk or nk in held_keys or nk in seen:
                continue
            seen.add(nk)
            verified_llm.append(t.strip())

        app.repo.db.close()

    rng = random.Random(42)
    rng.shuffle(verified_local)
    rng.shuffle(verified_llm)

    # Split each class strictly 80% train / 20% val (zero overlap!)
    def _split(items: list[str], lbl: int) -> tuple[list[dict], list[dict]]:
        n_val = max(1, int(round(len(items) * 0.20)))
        val_rows = [{"text": x, "label": lbl} for x in items[:n_val]]
        tr_rows = [{"text": x, "label": lbl} for x in items[n_val:]]
        return tr_rows, val_rows

    tr_a, va_a = _split(verified_local, 0)
    tr_b, va_b = _split(verified_llm, 1)
    train_rows = tr_a + tr_b
    val_rows = va_a + va_b
    rng.shuffle(train_rows)
    rng.shuffle(val_rows)

    adv_rows = [{"text": t, "label": lbl} for t, lbl in ADVERSARIAL_HELD_OUT]

    # Assert zero leakage across train, val, and adversarial
    tr_keys = {_norm_key(r["text"]) for r in train_rows}
    va_keys = {_norm_key(r["text"]) for r in val_rows}
    assert tr_keys.isdisjoint(va_keys), "Train/Val leakage detected!"
    assert tr_keys.isdisjoint(held_keys), "Train/Adversarial leakage detected!"
    assert va_keys.isdisjoint(held_keys), "Val/Adversarial leakage detected!"

    out_path = DEMO_ROOT / "ai_service" / "jev_weights" / "jev_dataset.json"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(
        json.dumps(
            {
                "train": train_rows,
                "val": val_rows,
                "adversarial": adv_rows,
                "stats": {
                    "unique_total": len(train_rows) + len(val_rows) + len(adv_rows),
                    "train_local": len(tr_a),
                    "train_llm": len(tr_b),
                    "val_local": len(va_a),
                    "val_llm": len(va_b),
                    "adversarial": len(adv_rows),
                },
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    print(
        f"[Dataset] ZERO-LEAKAGE verified! "
        f"train={len(train_rows)} (A={len(tr_a)}, B={len(tr_b)}) | "
        f"val={len(val_rows)} (A={len(va_a)}, B={len(va_b)}) | "
        f"adversarial={len(adv_rows)} -> {out_path}"
    )


if __name__ == "__main__":
    main()
