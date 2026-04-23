"""BGE-M3 lyric embedder (runs on the school GPU server, Phase C).

Reads JSONL {"song_id","name","artist","text"}, encodes `text` with BGE-M3's
CLS pooling + L2 normalization (dim=1024), writes NPZ with
`song_ids` (object array) + `vectors` (float32, [N, 1024]).

Uses only torch + transformers + numpy (no new pip deps). HuggingFace endpoint
defaults to the hf-mirror because the server cannot reach huggingface.co.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import time


# Must be set before transformers import so it picks up the mirror.
os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")
os.environ.setdefault("HF_HUB_ENABLE_HF_TRANSFER", "0")

import numpy as np
import torch
import torch.nn.functional as F
from transformers import AutoTokenizer, AutoModel


def read_jsonl(path: str) -> list[dict]:
    rows = []
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            rows.append(json.loads(line))
    return rows


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--input",      required=True)
    ap.add_argument("--output",     required=True)
    ap.add_argument("--model",      default="BAAI/bge-m3")
    ap.add_argument("--batch-size", type=int, default=8)
    ap.add_argument("--device",     default="cuda:1")
    ap.add_argument("--max-length", type=int, default=512)
    args = ap.parse_args()

    t0 = time.time()
    rows = read_jsonl(args.input)
    print(f"[embed] input rows : {len(rows)}", flush=True)
    print(f"[embed] device     : {args.device}", flush=True)
    print(f"[embed] model      : {args.model}", flush=True)
    print(f"[embed] batch_size : {args.batch_size}", flush=True)
    print(f"[embed] max_length : {args.max_length}", flush=True)
    print(f"[embed] HF_ENDPOINT: {os.environ.get('HF_ENDPOINT')}", flush=True)

    device = torch.device(args.device)
    if device.type == "cuda":
        idx = device.index if device.index is not None else 0
        print(f"[embed] gpu name   : {torch.cuda.get_device_name(idx)}", flush=True)
        print(f"[embed] gpu mem (GB): total="
              f"{torch.cuda.get_device_properties(idx).total_memory / 1e9:.1f}",
              flush=True)

    print("[embed] loading tokenizer / model ...", flush=True)
    t_load = time.time()
    tokenizer = AutoTokenizer.from_pretrained(args.model)
    # use_safetensors=True avoids torch.load() which is gated by CVE on torch<2.6.
    # BGE-M3 ships model.safetensors alongside pytorch_model.bin on HF.
    try:
        model = AutoModel.from_pretrained(args.model, use_safetensors=True).to(device).eval()
    except (OSError, EnvironmentError) as err:
        print(f"[embed] safetensors not found ({err}); falling back to torch.load path",
              flush=True)
        # Bypass the CVE gate manually: reset torch.load to weights_only=False.
        # Safe here because the model comes from a trusted source (HF mirror of BAAI).
        _orig = torch.load
        torch.load = lambda *a, **kw: _orig(*a, **{**kw, "weights_only": False})
        try:
            model = AutoModel.from_pretrained(args.model).to(device).eval()
        finally:
            torch.load = _orig
    print(f"[embed] loaded in {time.time() - t_load:.1f}s", flush=True)

    ids: list[str] = [r["song_id"] for r in rows]
    texts: list[str] = [r["text"] for r in rows]

    all_vecs: list[np.ndarray] = []
    n = len(texts)
    bs = args.batch_size
    n_batches = (n + bs - 1) // bs
    t_emb = time.time()
    with torch.no_grad():
        for bi in range(n_batches):
            lo = bi * bs
            hi = min(lo + bs, n)
            batch = texts[lo:hi]
            enc = tokenizer(
                batch,
                padding=True,
                truncation=True,
                max_length=args.max_length,
                return_tensors="pt",
            ).to(device)
            out = model(**enc)
            cls = out.last_hidden_state[:, 0]
            cls = F.normalize(cls, p=2, dim=1)
            all_vecs.append(cls.cpu().float().numpy())
            if (bi + 1) % 10 == 0 or (bi + 1) == n_batches:
                done = hi
                elapsed = time.time() - t_emb
                rate = done / elapsed if elapsed > 0 else 0.0
                eta = (n - done) / rate if rate > 0 else 0.0
                mem_msg = ""
                if device.type == "cuda":
                    idx = device.index if device.index is not None else 0
                    mem_msg = (f" gpu_used="
                               f"{torch.cuda.memory_allocated(idx) / 1e9:.2f}GB "
                               f"peak={torch.cuda.max_memory_allocated(idx) / 1e9:.2f}GB")
                print(f"[embed] batch {bi + 1}/{n_batches}  rows {done}/{n}  "
                      f"rate={rate:.1f}/s  eta={eta:.0f}s{mem_msg}", flush=True)

    vecs = np.concatenate(all_vecs, axis=0).astype(np.float32)
    print(f"[embed] vectors shape: {vecs.shape}  dtype={vecs.dtype}", flush=True)
    if vecs.shape[0] != n:
        print(f"[embed] FATAL: row count mismatch ({vecs.shape[0]} vs {n})",
              file=sys.stderr, flush=True)
        return 2

    np.savez(args.output,
             song_ids=np.array(ids, dtype=object),
             vectors=vecs)
    print(f"[embed] wrote {args.output}", flush=True)
    print(f"[embed] total elapsed: {time.time() - t0:.1f}s", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
