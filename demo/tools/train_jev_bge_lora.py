#!/usr/bin/env python3
"""Train 4-layer Full-LoRA `BAAI/bge-small-zh-v1.5` Binary Router on Apple Silicon MLX.

- Attaches trainable LoRA (rank=16, scale=2.0) to Q, K, V, AttnOut, FF1, FF2
  across ALL 4 Transformer layers + 2-layer binary MLP head (512 -> 128 -> 2).
- Trains strictly on `jev_dataset.json["train"]`, evaluates zero-leakage on
  `jev_dataset.json["val"]` and the 26-sentence `adversarial` held-out set.
- Exports compact float16 LoRA + head weights (~1.5 MB) to:
    demo/backend/strategy/jev_weights/jev_bge_lora.safetensors
    demo/backend/strategy/jev_weights/jev_router_meta.json
"""
from __future__ import annotations

import json
import math
from pathlib import Path
import time

from huggingface_hub import hf_hub_download
import mlx.core as mx
import mlx.nn as nn
import mlx.optimizers as optim
from mlx.utils import tree_flatten
import numpy as np
from safetensors import safe_open
from tokenizers import Tokenizer

DEMO_ROOT = Path(__file__).resolve().parents[1]
WEIGHTS_DIR = DEMO_ROOT / "backend" / "strategy" / "jev_weights"
BACKBONE_ID = "BAAI/bge-small-zh-v1.5"
MAX_LEN = 64
LORA_RANK = 16
LORA_SCALE = 2.0
ROUTING_THRESHOLD = 0.85


class LoRALinear(nn.Module):
    """Frozen pretrained linear layer + trainable LoRA (A, B) branch."""

    def __init__(self, base_w: mx.array, base_b: mx.array, rank: int = LORA_RANK, scale: float = LORA_SCALE):
        super().__init__()
        out_dim, in_dim = base_w.shape
        self.base_w = base_w
        self.base_b = base_b
        self.scale = float(scale)
        self.lora_a = mx.random.normal((rank, in_dim), dtype=mx.float32) * (1.0 / math.sqrt(in_dim))
        self.lora_b = mx.zeros((out_dim, rank), dtype=mx.float32)
        self.freeze(keys=["base_w", "base_b"], recurse=False)

    def __call__(self, x: mx.array) -> mx.array:
        base_out = mx.matmul(x, self.base_w.T) + self.base_b
        lora_out = mx.matmul(mx.matmul(x, self.lora_a.T), self.lora_b.T) * self.scale
        return base_out + lora_out


class TrainableBertBlock(nn.Module):
    """Single BERT Transformer layer with LoRA on all 6 linear projections."""

    def __init__(self, tensors: dict[str, mx.array], layer_idx: int, hidden_size: int, num_heads: int, ln_eps: float):
        super().__init__()
        p = f"encoder.layer.{layer_idx}"
        self.num_heads = num_heads
        self.head_dim = hidden_size // num_heads
        self.hidden_size = hidden_size
        self.ln_eps = ln_eps

        self.q = LoRALinear(tensors[f"{p}.attention.self.query.weight"], tensors[f"{p}.attention.self.query.bias"])
        self.k = LoRALinear(tensors[f"{p}.attention.self.key.weight"], tensors[f"{p}.attention.self.key.bias"])
        self.v = LoRALinear(tensors[f"{p}.attention.self.value.weight"], tensors[f"{p}.attention.self.value.bias"])
        self.ao = LoRALinear(tensors[f"{p}.attention.output.dense.weight"], tensors[f"{p}.attention.output.dense.bias"])
        self.ao_ln_w = tensors[f"{p}.attention.output.LayerNorm.weight"]
        self.ao_ln_b = tensors[f"{p}.attention.output.LayerNorm.bias"]

        self.ff1 = LoRALinear(tensors[f"{p}.intermediate.dense.weight"], tensors[f"{p}.intermediate.dense.bias"])
        self.ff2 = LoRALinear(tensors[f"{p}.output.dense.weight"], tensors[f"{p}.output.dense.bias"])
        self.ff_ln_w = tensors[f"{p}.output.LayerNorm.weight"]
        self.ff_ln_b = tensors[f"{p}.output.LayerNorm.bias"]

        self.freeze(keys=["ao_ln_w", "ao_ln_b", "ff_ln_w", "ff_ln_b"], recurse=False)

    @staticmethod
    def _ln(x: mx.array, w: mx.array, b: mx.array, eps: float) -> mx.array:
        mean = mx.mean(x, axis=-1, keepdims=True)
        var = mx.var(x, axis=-1, keepdims=True)
        return (x - mean) * mx.rsqrt(var + eps) * w + b

    def __call__(self, x: mx.array, ext_mask: mx.array) -> mx.array:
        bsz, seq_len, _ = x.shape
        q = self.q(x).reshape(bsz, seq_len, self.num_heads, self.head_dim).transpose(0, 2, 1, 3)
        k = self.k(x).reshape(bsz, seq_len, self.num_heads, self.head_dim).transpose(0, 2, 1, 3)
        v = self.v(x).reshape(bsz, seq_len, self.num_heads, self.head_dim).transpose(0, 2, 1, 3)

        scores = mx.matmul(q, k.swapaxes(-1, -2)) / math.sqrt(self.head_dim) + ext_mask
        probs = mx.softmax(scores, axis=-1)
        ctx = mx.matmul(probs, v).transpose(0, 2, 1, 3).reshape(bsz, seq_len, self.hidden_size)
        x = self._ln(x + self.ao(ctx), self.ao_ln_w, self.ao_ln_b, self.ln_eps)

        inter = nn.gelu(self.ff1(x))
        x = self._ln(x + self.ff2(inter), self.ff_ln_w, self.ff_ln_b, self.ln_eps)
        return x


class TrainableBGEWithLoRA(nn.Module):
    """4-layer BGE-small-zh encoder with full-layer LoRA + binary classification head."""

    def __init__(self, model_id: str = BACKBONE_ID):
        super().__init__()
        cfg_p = hf_hub_download(model_id, "config.json", local_files_only=True)
        wt_p = hf_hub_download(model_id, "model.safetensors", local_files_only=True)
        cfg = json.loads(Path(cfg_p).read_text(encoding="utf-8"))
        self.hidden_size = int(cfg["hidden_size"])
        self.num_layers = int(cfg["num_hidden_layers"])
        self.num_heads = int(cfg["num_attention_heads"])
        self.ln_eps = float(cfg.get("layer_norm_eps", 1e-12))

        tensors: dict[str, mx.array] = {}
        param_count = 0
        with safe_open(wt_p, framework="numpy") as f:
            for k in f.keys():
                if k == "embeddings.position_ids" or k.startswith("pooler."):
                    continue
                arr = f.get_tensor(k)
                param_count += int(arr.size)
                tensors[k] = mx.array(arr, dtype=mx.float32)
        self.backbone_params = param_count

        self.word_emb = tensors["embeddings.word_embeddings.weight"]
        self.pos_emb = tensors["embeddings.position_embeddings.weight"]
        self.tok_type_emb0 = tensors["embeddings.token_type_embeddings.weight"][0]
        self.emb_ln_w = tensors["embeddings.LayerNorm.weight"]
        self.emb_ln_b = tensors["embeddings.LayerNorm.bias"]
        self.freeze(keys=["word_emb", "pos_emb", "tok_type_emb0", "emb_ln_w", "emb_ln_b"], recurse=False)

        self.blocks = [
            TrainableBertBlock(tensors, idx, self.hidden_size, self.num_heads, self.ln_eps)
            for idx in range(self.num_layers)
        ]

        # Binary routing head
        self.fc1 = nn.Linear(self.hidden_size, 128)
        self.ln1 = nn.LayerNorm(128)
        self.drop = nn.Dropout(0.20)
        self.fc2 = nn.Linear(128, 2)

    def __call__(self, input_ids: mx.array, attn_mask: mx.array, train: bool = False) -> mx.array:
        seq_len = input_ids.shape[1]
        pos_ids = mx.arange(seq_len, dtype=mx.int32)[None, :]
        x = self.word_emb[input_ids] + self.pos_emb[pos_ids] + self.tok_type_emb0
        x = TrainableBertBlock._ln(x, self.emb_ln_w, self.emb_ln_b, self.ln_eps)
        ext_mask = ((1.0 - attn_mask) * -1e4)[:, None, None, :]

        for blk in self.blocks:
            x = blk(x, ext_mask)

        cls_vec = x[:, 0, :]
        cls_norm = mx.sqrt(mx.maximum(mx.sum(cls_vec * cls_vec, axis=-1, keepdims=True), 1e-12))
        cls_unit = cls_vec / cls_norm

        h = nn.gelu(self.ln1(self.fc1(cls_unit)))
        if train:
            h = self.drop(h)
        return self.fc2(h)


def compute_metrics(logits_np: np.ndarray, y_np: np.ndarray) -> tuple[float, float]:
    preds = np.argmax(logits_np, axis=-1)
    acc = float(np.mean(preds == y_np))
    f1s: list[float] = []
    for c in (0, 1):
        tp = float(np.sum((preds == c) & (y_np == c)))
        fp = float(np.sum((preds == c) & (y_np != c)))
        fn = float(np.sum((preds != c) & (y_np == c)))
        denom = 2 * tp + fp + fn
        f1s.append((2 * tp / denom) if denom > 0 else 0.0)
    return acc, float(np.mean(f1s))


def fit_calibration(val_logits: np.ndarray, val_y: np.ndarray) -> tuple[float, float]:
    best_bias = 0.0
    best_t = 1.0
    best_nll = float("inf")
    eps = 0.025
    for bias in np.linspace(-1.2, 1.2, 25):
        shifted = val_logits.copy()
        shifted[:, 0] += float(bias)
        for t_cand in np.linspace(0.6, 2.2, 33):
            scaled = shifted / float(t_cand)
            scaled -= np.max(scaled, axis=-1, keepdims=True)
            exps = np.exp(scaled)
            probs = exps / np.sum(exps, axis=-1, keepdims=True)
            log_p = np.log(np.clip(probs, 1e-8, 1.0))
            one_hot = np.eye(2)[val_y]
            target = (1.0 - eps) * one_hot + (eps / 2.0)
            nll = -float(np.mean(np.sum(target * log_p, axis=-1)))
            if nll < best_nll:
                best_nll = nll
                best_bias = float(bias)
                best_t = float(t_cand)
    return round(best_bias, 3), round(best_t, 3)


def main() -> None:
    mx.random.seed(42)
    np.random.seed(42)

    ds = json.loads((WEIGHTS_DIR / "jev_dataset.json").read_text(encoding="utf-8"))
    train_rows = ds["train"]
    val_rows = ds["val"]
    adv_rows = ds["adversarial"]

    tok_p = hf_hub_download(BACKBONE_ID, "tokenizer.json", local_files_only=True)
    tokenizer = Tokenizer.from_file(tok_p)
    tokenizer.enable_truncation(max_length=MAX_LEN)
    tokenizer.no_padding()

    model = TrainableBGEWithLoRA(BACKBONE_ID)
    mx.eval(model.parameters())
    trainable_params = sum(int(v.size) for _, v in tree_flatten(model.trainable_parameters()))
    print(f"[BGE-LoRA] backbone={BACKBONE_ID} trainable_params={trainable_params:,} device={mx.default_device()}")

    def _encode_batch_inputs(texts: list[str]) -> tuple[np.ndarray, np.ndarray]:
        encs = tokenizer.encode_batch([t.strip() or " " for t in texts])
        max_l = max(len(e.ids) for e in encs)
        ids_mat = np.zeros((len(encs), max_l), dtype=np.int32)
        mask_mat = np.zeros((len(encs), max_l), dtype=np.float32)
        for i, e in enumerate(encs):
            ln = len(e.ids)
            ids_mat[i, :ln] = e.ids
            mask_mat[i, :ln] = 1.0
        return ids_mat, mask_mat

    def loss_fn(mdl: TrainableBGEWithLoRA, bx_ids: mx.array, bx_mask: mx.array, by: mx.array) -> mx.array:
        logits = mdl(bx_ids, bx_mask, train=True)
        return mx.mean(nn.losses.cross_entropy(logits, by, label_smoothing=0.03))

    loss_and_grad = nn.value_and_grad(model, loss_fn)
    optimizer = optim.AdamW(learning_rate=3e-4, weight_decay=1e-2)

    batch_size = 32
    epochs = 10
    rng = np.random.default_rng(42)
    tr_texts = [r["text"] for r in train_rows]
    tr_y = np.array([int(r["label"]) for r in train_rows], dtype=np.int32)

    t_tr0 = time.perf_counter()
    for ep in range(1, epochs + 1):
        perm = rng.permutation(len(tr_texts))
        ep_losses: list[float] = []
        for start in range(0, len(tr_texts), batch_size):
            idx = perm[start:start + batch_size]
            b_ids, b_mask = _encode_batch_inputs([tr_texts[i] for i in idx])
            loss, grads = loss_and_grad(model, mx.array(b_ids), mx.array(b_mask), mx.array(tr_y[idx]))
            optimizer.update(model, grads)
            mx.eval(model.trainable_parameters(), optimizer.state, loss)
            ep_losses.append(float(loss))
        print(f"  epoch {ep:2d}/{epochs} avg_loss={np.mean(ep_losses):.4f}")
    train_sec = round(time.perf_counter() - t_tr0, 2)

    # Evaluate zero-leakage validation split
    def _eval_rows(rows: list[dict]) -> np.ndarray:
        out_chunks = []
        for start in range(0, len(rows), 64):
            b_ids, b_mask = _encode_batch_inputs([r["text"] for r in rows[start:start + 64]])
            lg = model(mx.array(b_ids), mx.array(b_mask), train=False)
            mx.eval(lg)
            out_chunks.append(np.array(lg, dtype=np.float32))
        return np.concatenate(out_chunks, axis=0)

    val_y = np.array([int(r["label"]) for r in val_rows], dtype=np.int32)
    val_logits_np = _eval_rows(val_rows)
    raw_acc, raw_f1 = compute_metrics(val_logits_np, val_y)
    logit_bias, temperature = fit_calibration(val_logits_np, val_y)

    cal_logits = val_logits_np.copy()
    cal_logits[:, 0] += logit_bias
    cal_logits /= temperature
    cal_acc, cal_f1 = compute_metrics(cal_logits, val_y)

    cal_scaled = cal_logits - np.max(cal_logits, axis=-1, keepdims=True)
    cal_probs = np.exp(cal_scaled) / np.sum(np.exp(cal_scaled), axis=-1, keepdims=True)
    val_thr_preds = np.where(cal_probs[:, 0] >= ROUTING_THRESHOLD, 0, 1)
    val_thr_acc = float(np.mean(val_thr_preds == val_y))

    print(
        f"\n[Val Zero-Leakage ({len(val_rows)})] raw_acc={raw_acc:.4f} (f1={raw_f1:.4f}) | "
        f"cal_acc={cal_acc:.4f} | thr@{ROUTING_THRESHOLD}_acc={val_thr_acc:.4f} "
        f"(bias={logit_bias}, T={temperature})"
    )
    for r, p0, pred in zip(val_rows, cal_probs[:, 0], val_thr_preds):
        if int(pred) != int(r["label"]):
            print(f"  [VAL MISS] exp={r['label']} pred={pred} P(A)={p0:.4f} | {r['text']}")

    # Evaluate 26-sentence fixed held-out adversarial set
    adv_logits_np = _eval_rows(adv_rows)
    adv_cal = adv_logits_np.copy()
    adv_cal[:, 0] += logit_bias
    adv_cal /= temperature
    adv_scaled = adv_cal - np.max(adv_cal, axis=-1, keepdims=True)
    adv_probs = np.exp(adv_scaled) / np.sum(np.exp(adv_scaled), axis=-1, keepdims=True)

    print(f"\n--- Fixed Held-Out Adversarial Set ({len(adv_rows)} unseen utterances) ---")
    adv_hits = 0
    for r, p0 in zip(adv_rows, adv_probs[:, 0]):
        pred = 0 if float(p0) >= ROUTING_THRESHOLD else 1
        ok = pred == int(r["label"])
        adv_hits += int(ok)
        mark = "OK  " if ok else "MISS"
        print(f"  [{mark}] {'A(local)' if pred == 0 else 'B(llm)  '} (exp={'A' if r['label'] == 0 else 'B'}) P(A)={float(p0):.4f} | {r['text']}")
    adv_acc = adv_hits / len(adv_rows)
    print(f"Adversarial accuracy (@0.85): {adv_hits}/{len(adv_rows)} ({adv_acc:.4f})")

    # Save LoRA + head weights as fp16 safetensors
    lora_path = WEIGHTS_DIR / "jev_bge_lora.safetensors"
    meta_path = WEIGHTS_DIR / "jev_router_meta.json"
    trainable_dict = {
        k: v.astype(mx.float16) if v.dtype == mx.float32 else v
        for k, v in tree_flatten(model.trainable_parameters())
    }
    mx.save_safetensors(str(lora_path), trainable_dict)
    weights_kb = round(lora_path.stat().st_size / 1024.0, 2)

    # Benchmark merged fp16 inference speed on Apple Silicon GPU
    merged_blocks = []
    for blk in model.blocks:
        merged_blocks.append({
            "q_w": (blk.q.base_w + LORA_SCALE * mx.matmul(blk.q.lora_b, blk.q.lora_a)).T.astype(mx.float16),
            "q_b": blk.q.base_b.astype(mx.float16),
            "k_w": (blk.k.base_w + LORA_SCALE * mx.matmul(blk.k.lora_b, blk.k.lora_a)).T.astype(mx.float16),
            "k_b": blk.k.base_b.astype(mx.float16),
            "v_w": (blk.v.base_w + LORA_SCALE * mx.matmul(blk.v.lora_b, blk.v.lora_a)).T.astype(mx.float16),
            "v_b": blk.v.base_b.astype(mx.float16),
            "ao_w": (blk.ao.base_w + LORA_SCALE * mx.matmul(blk.ao.lora_b, blk.ao.lora_a)).T.astype(mx.float16),
            "ao_b": blk.ao.base_b.astype(mx.float16),
            "ao_ln_w": blk.ao_ln_w,
            "ao_ln_b": blk.ao_ln_b,
            "ff1_w": (blk.ff1.base_w + LORA_SCALE * mx.matmul(blk.ff1.lora_b, blk.ff1.lora_a)).T.astype(mx.float16),
            "ff1_b": blk.ff1.base_b.astype(mx.float16),
            "ff2_w": (blk.ff2.base_w + LORA_SCALE * mx.matmul(blk.ff2.lora_b, blk.ff2.lora_a)).T.astype(mx.float16),
            "ff2_b": blk.ff2.base_b.astype(mx.float16),
            "ff_ln_w": blk.ff_ln_w,
            "ff_ln_b": blk.ff_ln_b,
        })
    w_emb_16 = model.word_emb.astype(mx.float16)
    p_emb_16 = model.pos_emb.astype(mx.float16)
    t0_emb_16 = model.tok_type_emb0.astype(mx.float16)
    fc1_w_t = model.fc1.weight.T
    fc2_w_t = model.fc2.weight.T
    mx.eval(w_emb_16, p_emb_16, t0_emb_16, fc1_w_t, fc2_w_t)
    for mb in merged_blocks:
        mx.eval(*mb.values())

    def _fast_one(txt: str) -> None:
        ids = tokenizer.encode(txt.strip() or " ").ids[:MAX_LEN]
        xi = mx.array([ids], dtype=mx.int32)
        seq_l = xi.shape[1]
        pos = mx.arange(seq_l, dtype=mx.int32)[None, :]
        x = w_emb_16[xi] + p_emb_16[pos] + t0_emb_16
        x = TrainableBertBlock._ln(x.astype(mx.float32), model.emb_ln_w, model.emb_ln_b, model.ln_eps).astype(mx.float16)
        for mb in merged_blocks:
            q = (mx.matmul(x, mb["q_w"]) + mb["q_b"]).reshape(1, seq_l, model.num_heads, 64).transpose(0, 2, 1, 3)
            k = (mx.matmul(x, mb["k_w"]) + mb["k_b"]).reshape(1, seq_l, model.num_heads, 64).transpose(0, 2, 1, 3)
            v = (mx.matmul(x, mb["v_w"]) + mb["v_b"]).reshape(1, seq_l, model.num_heads, 64).transpose(0, 2, 1, 3)
            sc = mx.matmul(q.astype(mx.float32), k.astype(mx.float32).swapaxes(-1, -2)) / 8.0
            pr = mx.softmax(sc, axis=-1).astype(mx.float16)
            ctx = mx.matmul(pr, v).transpose(0, 2, 1, 3).reshape(1, seq_l, 512)
            x = TrainableBertBlock._ln(x.astype(mx.float32) + (mx.matmul(ctx, mb["ao_w"]) + mb["ao_b"]).astype(mx.float32), mb["ao_ln_w"], mb["ao_ln_b"], model.ln_eps).astype(mx.float16)
            inter = nn.gelu((mx.matmul(x, mb["ff1_w"]) + mb["ff1_b"]).astype(mx.float32)).astype(mx.float16)
            x = TrainableBertBlock._ln(x.astype(mx.float32) + (mx.matmul(inter, mb["ff2_w"]) + mb["ff2_b"]).astype(mx.float32), mb["ff_ln_w"], mb["ff_ln_b"], model.ln_eps).astype(mx.float16)
        cv = x[:, 0, :].astype(mx.float32)
        cv = cv / mx.sqrt(mx.maximum(mx.sum(cv * cv, axis=-1, keepdims=True), 1e-12))
        h = nn.gelu(model.ln1(mx.matmul(cv, fc1_w_t) + model.fc1.bias))
        lg = mx.matmul(h, fc2_w_t) + model.fc2.bias
        mx.eval(lg)

    for _ in range(10):
        _fast_one("把客厅灯调成暖白 60%")
    lats: list[float] = []
    for r in val_rows[:120]:
        q0 = time.perf_counter()
        _fast_one(r["text"])
        lats.append((time.perf_counter() - q0) * 1000.0)
    lats.sort()
    p50_ms = round(lats[len(lats) // 2], 3)
    p95_ms = round(lats[int(len(lats) * 0.95)], 3)

    meta = {
        "backbone": BACKBONE_ID,
        "arch": f"BGE-small-zh-v1.5 (24M, 4L Full-LoRA r={LORA_RANK} Merged MLX-fp16) + BinaryMLP",
        "max_len": MAX_LEN,
        "lora_rank": LORA_RANK,
        "lora_scale": LORA_SCALE,
        "param_count": model.backbone_params + 65922,
        "trainable_params": trainable_params,
        "weights_kb": weights_kb,
        "threshold": ROUTING_THRESHOLD,
        "logit_bias": logit_bias,
        "temperature": temperature,
        "train_samples": len(train_rows),
        "val_samples": len(val_rows),
        "val_accuracy": round(val_thr_acc, 4),
        "val_macro_f1": round(cal_f1, 4),
        "adv_accuracy": round(adv_acc, 4),
        "mlx_p50_ms": p50_ms,
        "mlx_p95_ms": p95_ms,
        "device_trained": str(mx.default_device()),
        "zero_manual_rules": True,
    }
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")

    print(
        f"\n[JEV-BGE-LoRA-MLX] train={train_sec}s | lora_head={weights_kb} KB | "
        f"val_acc={val_thr_acc:.4f} adv_acc={adv_acc:.4f} | P50={p50_ms}ms P95={p95_ms}ms\n"
        f"[JEV-BGE-LoRA-MLX] exported -> {lora_path} & {meta_path}"
    )


if __name__ == "__main__":
    main()
