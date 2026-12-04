"""Phase C orchestrator: prepare → upload → remote embed on GPU → download → load.

Steps:
  1. Local: run prepare_embed_batch.py → data/import/lyrics-batch.jsonl
  2. SSH   : connect to a remote GPU server (paramiko, config & password from env).
  3. Remote: mkdir -p <remote_root>/{input,output,logs}
  4. Upload: embed_lyrics.py + lyrics-batch.jsonl via SFTP.
  5. Remote: bash -lc "source <conda.sh> && conda activate <env> && python embed_lyrics.py ..."
             (stream stdout live into this console).
  6. Download: vectors.npz → data/import/vectors.npz.
  7. Local: run load_vectors.py.

Required env vars:
  CLAUDIO_GPU_HOST          Remote SSH hostname or IP
  CLAUDIO_GPU_USER          Remote SSH username
  CLAUDIO_GPU_PASSWORD      Remote SSH password (never logged)
  CLAUDIO_GPU_CONDA_SH      Remote path to conda.sh
  CLAUDIO_GPU_CONDA_ENV     Remote conda environment name
  CLAUDIO_GPU_REMOTE_ROOT   Remote working directory

Optional env vars:
  CLAUDIO_GPU_PORT          Remote SSH port (default: 22)
  CLAUDIO_GPU_DEVICE        PyTorch device (default: cuda:0)
  CLAUDIO_PYTHON            Local Python executable (default: sys.executable)
"""

from __future__ import annotations

import os
import subprocess
import sys
import time
from pathlib import Path

import paramiko


# ---- config -----------------------------------------------------------------

LOCAL_ROOT   = Path(__file__).resolve().parents[3]
LOCAL_PY     = os.environ.get("CLAUDIO_PYTHON") or sys.executable
SCRIPTS_DIR  = LOCAL_ROOT / "apps" / "taste" / "scripts"
DATA_IMPORT  = LOCAL_ROOT / "data" / "import"
JSONL_LOCAL  = DATA_IMPORT / "lyrics-batch.jsonl"
NPZ_LOCAL    = DATA_IMPORT / "vectors.npz"

SSH_HOST = os.environ.get("CLAUDIO_GPU_HOST", "")
SSH_PORT = int(os.environ.get("CLAUDIO_GPU_PORT", "22"))
SSH_USER = os.environ.get("CLAUDIO_GPU_USER", "")

REMOTE_CONDA_SH = os.environ.get("CLAUDIO_GPU_CONDA_SH", "")
REMOTE_ENV      = os.environ.get("CLAUDIO_GPU_CONDA_ENV", "")
REMOTE_ROOT     = os.environ.get("CLAUDIO_GPU_REMOTE_ROOT", "")

DEVICE     = os.environ.get("CLAUDIO_GPU_DEVICE", "cuda:0")
BATCH_SIZE = 8
MAX_LENGTH = 512
TIMEOUT    = 3600  # seconds for remote embed


# ---- helpers ----------------------------------------------------------------

def run_local(cmd: list[str]) -> None:
    print(f"\n[local] $ {' '.join(cmd)}", flush=True)
    rc = subprocess.call(cmd)
    if rc != 0:
        raise SystemExit(f"[local] command failed with rc={rc}")


def sftp_mkdirs(sftp: paramiko.SFTPClient, remote_dir: str) -> None:
    """Recursive mkdir via SFTP (stat then mkdir each segment)."""
    parts = remote_dir.strip("/").split("/")
    cur = ""
    for p in parts:
        cur += "/" + p
        try:
            sftp.stat(cur)
        except IOError:
            sftp.mkdir(cur)


def stream_command(client: paramiko.SSHClient, cmd: str, timeout: int) -> int:
    """Run a remote command, stream stdout+stderr line-by-line to our console.

    Returns the exit status.
    """
    transport = client.get_transport()
    if transport is None:
        raise RuntimeError("transport not established")
    chan = transport.open_session()
    chan.settimeout(None)
    chan.get_pty()  # ensures combined stream; prevents huge buffering
    chan.exec_command(cmd)

    # read until channel closes or timeout
    t_start = time.time()
    buf_out = b""
    while True:
        if chan.recv_ready():
            data = chan.recv(65536)
            if not data:
                break
            buf_out += data
            while b"\n" in buf_out:
                line, buf_out = buf_out.split(b"\n", 1)
                print(line.decode("utf-8", "replace"), flush=True)
        if chan.recv_stderr_ready():
            data = chan.recv_stderr(65536)
            if data:
                # stderr from `tee`/tokenizer download progress; show it too
                sys.stderr.write(data.decode("utf-8", "replace"))
                sys.stderr.flush()
        if chan.exit_status_ready() and not chan.recv_ready() and not chan.recv_stderr_ready():
            break
        if time.time() - t_start > timeout:
            chan.close()
            raise TimeoutError(f"remote command exceeded {timeout}s")
        time.sleep(0.1)

    if buf_out:
        print(buf_out.decode("utf-8", "replace"), flush=True)
    return chan.recv_exit_status()


# ---- main -------------------------------------------------------------------

def main() -> int:
    pw = os.environ.get("CLAUDIO_GPU_PASSWORD")
    missing = [
        name for name, val in (
            ("CLAUDIO_GPU_HOST", SSH_HOST),
            ("CLAUDIO_GPU_USER", SSH_USER),
            ("CLAUDIO_GPU_PASSWORD", pw),
            ("CLAUDIO_GPU_CONDA_SH", REMOTE_CONDA_SH),
            ("CLAUDIO_GPU_CONDA_ENV", REMOTE_ENV),
            ("CLAUDIO_GPU_REMOTE_ROOT", REMOTE_ROOT),
        )
        if not val
    ]
    if missing:
        print(f"[run] ERROR: missing required env vars: {', '.join(missing)}", file=sys.stderr)
        return 2

    DATA_IMPORT.mkdir(parents=True, exist_ok=True)

    # 1. local prepare -------------------------------------------------------
    print("=" * 72)
    print("Phase C step 1/5 — local prepare_embed_batch.py")
    print("=" * 72)
    run_local([
        LOCAL_PY, str(SCRIPTS_DIR / "prepare_embed_batch.py"),
        "--taste-db", str(LOCAL_ROOT / "data" / "taste.db"),
        "--output",   str(JSONL_LOCAL),
    ])
    if not JSONL_LOCAL.exists() or JSONL_LOCAL.stat().st_size == 0:
        print("[run] ERROR: JSONL not produced", file=sys.stderr)
        return 2
    jsonl_size = JSONL_LOCAL.stat().st_size
    print(f"[run] JSONL size: {jsonl_size / 1024:.1f} KB")

    # 2. connect ssh ---------------------------------------------------------
    print("=" * 72)
    print(f"Phase C step 2/5 — ssh {SSH_USER}@{SSH_HOST}:{SSH_PORT}")
    print("=" * 72)
    client = paramiko.SSHClient()
    client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
    client.connect(
        SSH_HOST, port=SSH_PORT, username=SSH_USER,
        password=pw, timeout=30,
        allow_agent=False, look_for_keys=False,
    )
    print("[run] ssh connected")

    try:
        # 3. remote mkdirs + upload -----------------------------------------
        print("=" * 72)
        print("Phase C step 3/5 — remote mkdir + upload")
        print("=" * 72)
        sftp = client.open_sftp()
        for sub in ("", "/input", "/output", "/logs"):
            sftp_mkdirs(sftp, REMOTE_ROOT + sub)

        remote_script = f"{REMOTE_ROOT}/embed_lyrics.py"
        remote_jsonl  = f"{REMOTE_ROOT}/input/lyrics-batch.jsonl"

        print(f"[run] upload embed_lyrics.py -> {remote_script}")
        sftp.put(str(SCRIPTS_DIR / "embed_lyrics.py"), remote_script)
        print(f"[run] upload lyrics-batch.jsonl -> {remote_jsonl}")
        sftp.put(str(JSONL_LOCAL), remote_jsonl)
        sftp.close()

        # 4. remote embed ----------------------------------------------------
        print("=" * 72)
        print("Phase C step 4/5 — remote embed_lyrics.py (GPU)")
        print("=" * 72)
        ts = time.strftime("%Y%m%d-%H%M%S")
        remote_log = f"{REMOTE_ROOT}/logs/embed-{ts}.log"
        remote_cmd = (
            f"bash -lc '"
            f"source {REMOTE_CONDA_SH} && conda activate {REMOTE_ENV} && "
            f"cd {REMOTE_ROOT} && export HF_ENDPOINT=https://hf-mirror.com && "
            f"python embed_lyrics.py "
            f"--input input/lyrics-batch.jsonl "
            f"--output output/vectors.npz "
            f"--device {DEVICE} --batch-size {BATCH_SIZE} --max-length {MAX_LENGTH} "
            f"2>&1 | tee {remote_log}"
            f"'"
        )
        t_remote = time.time()
        rc = stream_command(client, remote_cmd, timeout=TIMEOUT)
        print(f"[run] remote rc={rc}  elapsed={time.time() - t_remote:.1f}s")
        if rc != 0:
            print("[run] ERROR: remote embed failed", file=sys.stderr)
            return 3

        # verify remote NPZ exists
        sftp = client.open_sftp()
        remote_npz = f"{REMOTE_ROOT}/output/vectors.npz"
        try:
            st = sftp.stat(remote_npz)
            print(f"[run] remote NPZ size: {st.st_size / 1e6:.2f} MB")
        except IOError:
            print("[run] ERROR: remote NPZ missing", file=sys.stderr)
            sftp.close()
            return 3

        # 5. download --------------------------------------------------------
        print("=" * 72)
        print("Phase C step 5/5 — download vectors.npz + local load")
        print("=" * 72)
        sftp.get(remote_npz, str(NPZ_LOCAL))
        sftp.close()
        print(f"[run] downloaded -> {NPZ_LOCAL}  "
              f"({NPZ_LOCAL.stat().st_size / 1e6:.2f} MB)")

    finally:
        client.close()

    # 6. local load ----------------------------------------------------------
    run_local([
        LOCAL_PY, str(SCRIPTS_DIR / "load_vectors.py"),
        "--taste-db", str(LOCAL_ROOT / "data" / "taste.db"),
        "--input",    str(NPZ_LOCAL),
    ])

    print("\n[run] Phase C done.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
