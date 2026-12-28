#!/usr/bin/env bash
# scripts/setup.sh — idempotent environment setup for Wavesmith.
# macOS / Apple Silicon. On Linux the engine steps are the same and were never run (docs/LINUX_CUDA.md).
# Re-running is always safe: every step checks completeness (not mere existence)
# before acting, or is itself idempotent.
#
# Steps: toolchain checks → engine clone+pin → engine deps (uv sync) → model
# weights → demucs → app deps → .env → db migrate → optional Ollama notes.
# Optional steps (Ollama) are non-fatal: they warn and continue.
#
#   --no-engine   only the app: no engine, models, stems, MIDI or aligner. install.sh --demo uses it.
#   WAVESMITH_INSTALLER=1   set by install.sh, which has more to do after this.
set -uo pipefail
# The Hugging Face downloader reports usage unless told not to. Settings downloads models the same way.
export HF_HUB_DISABLE_TELEMETRY=1

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENGINE_TAG="v0.1.8"
ENGINE_COMMIT="dce621408bee8c31b4fcf4811682eb9359e1bc94" # M0-verified (ENGINE_NOTES.md)
ENGINE_REPO="https://github.com/ace-step/ACE-Step-1.5"
LYRICS_MODEL_DEFAULT="dolphin3:8b"

ENGINE=1
case "${1:-}" in
  "") ;;
  --no-engine) ENGINE=0 ;;
  *) printf 'Unknown option: %s\nThe only one is --no-engine.\n' "$1" >&2; exit 2 ;;
esac

# Linux: the installer keeps Node, pnpm and uv here.
if [[ -d "${HOME}/.local/share/wavesmith/bin" ]]; then
  export PATH="${HOME}/.local/share/wavesmith/bin:${PATH}"
fi
# shellcheck source=scripts/use-node.sh
source "$ROOT/scripts/use-node.sh"
wavesmith_need_node "$ROOT" || exit 1

ok()   { printf '✅ %s\n' "$1"; }
fail() { printf '❌ %s\n' "$1"; exit 1; }
warn() { printf '⚠️  %s\n' "$1"; }

# The web UI reads data/setup-progress.json while this script runs.
# It says which process that is (cli/process-note.ts): one that is gone is not under way any more.
SETUP_PROCESS="$(node --disable-warning=ExperimentalWarning --experimental-strip-types "$ROOT/cli/process-note.ts" "$$" 2>/dev/null || true)"
write_progress() {
  local phase="$1" percent="$2" eta="$3" message="$4" running="$5"
  [[ -n "${PROGRESS_FILE:-}" ]] || return 0
  mkdir -p "$(dirname "$PROGRESS_FILE")"
  PHASE="$phase" PERCENT="$percent" ETA="$eta" MESSAGE="$message" RUNNING="$running" \
    PROCESS="$SETUP_PROCESS" PROGRESS_OUT="$PROGRESS_FILE" node << 'NODE' || true
const fs = require("node:fs");
const num = (value) => {
  if (value == null || value === "" || value === "null") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};
const body = {
  running: process.env.RUNNING === "1",
  phase: process.env.PHASE || "setup",
  percent: num(process.env.PERCENT),
  etaSeconds: num(process.env.ETA),
  message: process.env.MESSAGE || "Setting up Wavesmith",
  updatedAt: new Date().toISOString(),
  process: JSON.parse(process.env.PROCESS || "null"),
};
const out = process.env.PROGRESS_OUT;
fs.writeFileSync(`${out}.tmp`, JSON.stringify(body));
fs.renameSync(`${out}.tmp`, out);
NODE
}

# WAVESMITH_PROGRESS_BEGIN
# The two parts of the models: what each puts in the checkpoints folder, and its size when done.
# Sizes from du on 2026-12-24 (docs/ENGINE_NOTES.md): part 1 was measured by itself. Part 2 is what the whole
# engine folder had left after part 1, the programs and the environment. Unfinished files wait in a .cache beside them.
# Only these folders are measured, so other models do not count, and neither does the other part.
PART_1=(acestep-v15-turbo acestep-5Hz-lm-1.7B Qwen3-Embedding-0.6B vae .cache)
PART_1_BYTES=10092000000
PART_2=(acestep-v15-base)
PART_2_BYTES=4740000000

# Bytes in the folders $2... of folder $1. Missing ones count as nothing.
part_bytes() {
  local parent="$1" name found=()
  shift
  for name in "$@"; do
    if [[ -d "$parent/$name" ]]; then found+=("$parent/$name"); fi
  done
  if [[ "${#found[@]}" -eq 0 ]]; then echo 0; return; fi
  du -sk "${found[@]}" 2>/dev/null | awk '{ sum += $1 } END { printf "%.0f\n", sum * 1024 }'
}

# Prints "<percent> <seconds left, or null>" of one part.
# $1 its size at the start, $2 size now, $3 size when done, $4 seconds since the start.
# The percent is of the whole part, so one that goes on after a stop begins where it truly is.
# The time comes from what arrived since the start. The downloader writes in large jumps: before
# the first 200 MB, a time would be off by hours.
download_progress() {
  local base="$1" now="$2" target="$3" elapsed="$4" pct eta="null"
  local gained=$((now - base))
  pct=$((now * 100 / target))
  if [[ "$pct" -gt 99 ]]; then pct=99; fi
  if [[ "$elapsed" -ge 10 && "$gained" -ge 200000000 && "$target" -gt "$now" ]]; then
    eta=$(((target - now) * elapsed / gained))
  fi
  printf '%s %s\n' "$pct" "$eta"
}
# WAVESMITH_PROGRESS_END

# $1 process of the download, $2 message, $3 size when done, $4... its folders
watch_download() {
  local pid="$1" message="$2" target="$3" dir="$ENGINE_DIR/checkpoints"
  shift 3
  local base_b start_s pct eta
  base_b="$(part_bytes "$dir" "$@")"
  start_s="$(date +%s)"
  while kill -0 "$pid" 2>/dev/null; do
    read -r pct eta <<<"$(download_progress "$base_b" "$(part_bytes "$dir" "$@")" "$target" $(($(date +%s) - start_s)))"
    write_progress "weights" "$pct" "$eta" "$message" 1
    sleep 2
  done
}

on_setup_exit() {
  local status=$?
  if [[ "$status" -ne 0 ]]; then
    write_progress "failed" "null" "null" "Setup stopped before it finished. Run the installer again." 0 || true
  fi
}
trap on_setup_exit EXIT

# ── 1. Toolchain ─────────────────────────────────────────────────────────────
if [[ "$(uname -s)" == "Darwin" ]]; then
  command -v brew >/dev/null || fail "Homebrew missing — install from https://brew.sh"
  ok "Homebrew $(brew --version | head -1 | awk '{print $2}')"

  ok "Node $(node --version)"

  command -v pnpm >/dev/null || fail "pnpm missing — brew install pnpm"
  ok "pnpm $(pnpm --version)"

  if ! command -v uv >/dev/null; then
    echo "Installing uv..."
    brew install uv || fail "uv install failed"
  fi
  ok "uv $(uv --version | awk '{print $2}')"

  command -v ffmpeg >/dev/null || { echo "Installing ffmpeg..."; brew install ffmpeg || fail "ffmpeg install failed"; }
  ok "ffmpeg $(ffmpeg -version 2>/dev/null | head -1 | awk '{print $3}')"
else
  needed=(node pnpm)
  if [[ $ENGINE -eq 1 ]]; then needed+=(git uv ffmpeg); fi
  for tool in "${needed[@]}"; do
    command -v "$tool" >/dev/null || fail "$tool missing — run scripts/install.sh, which gets it or says how to"
  done
  ok "Node $(node --version), pnpm $(pnpm --version)"
fi

# ── 2. .env (early: later steps read DATA_DIR / ENGINE_DIR from it) ──────────
if [[ ! -f "$ROOT/.env" ]]; then
  cp "$ROOT/.env.example" "$ROOT/.env"
  ok ".env created from .env.example"
else
  ok ".env present"
fi
wavesmith_env "$ROOT" production || fail "Setup can't go on with that setting."
ENGINE_DIR="${ENGINE_DIR:-$ROOT/engine/ACE-Step-1.5}"
if [[ "$ENGINE_DIR" != /* ]]; then ENGINE_DIR="$ROOT/${ENGINE_DIR#./}"; fi
DATA_DIR="${DATA_DIR:-./data}"
if [[ "$DATA_DIR" = /* ]]; then
  PROGRESS_FILE="$DATA_DIR/setup-progress.json"
else
  PROGRESS_FILE="$ROOT/${DATA_DIR#./}/setup-progress.json"
fi
if [[ $ENGINE -eq 1 ]]; then
  write_progress "setup" "null" "null" "Installing the music engine" 1

  # ── 3. Engine: clone + pin ───────────────────────────────────────────────────
  if [[ ! -d "$ENGINE_DIR/.git" ]]; then
    echo "Cloning engine ($ENGINE_TAG)..."
    git clone --branch "$ENGINE_TAG" --depth 1 "$ENGINE_REPO" "$ENGINE_DIR" || fail "engine clone failed"
  fi
  PINNED="$(git -C "$ENGINE_DIR" describe --tags 2>/dev/null || echo unknown)"
  ACTUAL_COMMIT="$(git -C "$ENGINE_DIR" rev-parse HEAD 2>/dev/null || echo unknown)"
  [[ "$PINNED" == "$ENGINE_TAG" ]] || warn "engine at '$PINNED', expected $ENGINE_TAG"
  [[ "$ACTUAL_COMMIT" == "$ENGINE_COMMIT" ]] || \
    warn "engine commit $ACTUAL_COMMIT drifted from M0-verified $ENGINE_COMMIT — the verified contract in docs/ENGINE_NOTES.md may not apply"
  ok "Engine pinned at $PINNED ($ACTUAL_COMMIT)"

  # ── 4. Engine deps (uv sync is itself the idempotent check: ~1 s when satisfied) ──
  [[ -d "$ENGINE_DIR/.venv" ]] || echo "Installing engine dependencies (uv sync — several minutes, 1.4 GB on a Mac)..."
  (cd "$ENGINE_DIR" && unset VIRTUAL_ENV && uv sync) || fail "uv sync failed"
  ok "Engine deps in sync"

  # ── 5. Model weights (15 GB in two parts: 10 GB, then 5 GB) ──────────────────
  WEIGHTS_OK=1
  for f in "acestep-v15-turbo/model.safetensors" "acestep-5Hz-lm-1.7B/model.safetensors" \
           "Qwen3-Embedding-0.6B/model.safetensors" "vae/diffusion_pytorch_model.safetensors"; do
    [[ -f "$ENGINE_DIR/checkpoints/$f" ]] || WEIGHTS_OK=0
  done
  if [[ $WEIGHTS_OK -eq 0 ]]; then
    part_message="Downloading the music models, part 1 of 2 (10 of 15 GB, one time)"
    echo "$part_message. This is the long step..."
    (
      cd "$ENGINE_DIR" && unset VIRTUAL_ENV && uv run acestep-download
    ) &
    download_pid=$!
    watch_download "$download_pid" "$part_message" "$PART_1_BYTES" "${PART_1[@]}"
    wait "$download_pid" || \
      fail "model download failed — if it stalls, see the direct-download fallback in docs/DECISIONS.md"
  fi
  ok "Model weights present"

  # Base DiT is only for Extend (task_type=complete). Turbo stays the default forge.
  # Non-fatal: a failed download leaves Extend disabled and everything else working.
  BASE_WEIGHT="$ENGINE_DIR/checkpoints/acestep-v15-base/model.safetensors"
  if [[ ! -f "$BASE_WEIGHT" ]]; then
    part_message="Downloading the music models, part 2 of 2 (5 of 15 GB): the model for Make it longer"
    echo "$part_message..."
    (
      cd "$ENGINE_DIR" && unset VIRTUAL_ENV && uv run acestep-download -m acestep-v15-base
    ) &
    download_pid=$!
    watch_download "$download_pid" "$part_message" "$PART_2_BYTES" "${PART_2[@]}"
    wait "$download_pid" || \
      warn "acestep-v15-base download failed — Extend stays unavailable until weights are present. Turbo forge still works."
  fi
  if [[ -f "$BASE_WEIGHT" ]]; then ok "Base model weights present (Extend)"; else warn "Base model not downloaded (Extend disabled)"; fi

  # Else the page would stay at the last download's 99% for the several minutes that these take.
  write_progress "tools" "null" "null" "Installing the tools that time lyrics, split a song into parts and write notes" 1

  # Lyric aligner: stable-ts + Whisper, CPU, offline after the first weight download.
  ALIGN_VENV="$ROOT/.venv-align"
  if [[ ! -x "$ALIGN_VENV/bin/python" ]] || ! "$ALIGN_VENV/bin/python" -c "import stable_whisper" >/dev/null 2>&1; then
    echo "Installing the lyric aligner (stable-ts, CPU)..."
    if uv venv "$ALIGN_VENV" --python 3.12; then
      uv pip install --python "$ALIGN_VENV/bin/python" "stable-ts" || \
        warn "lyric aligner install failed — section times stay estimated until .venv-align exists"
    else
      warn "lyric aligner install failed — section times stay estimated until .venv-align exists"
    fi
  fi
  if [[ -x "$ALIGN_VENV/bin/python" ]] && "$ALIGN_VENV/bin/python" -c "import stable_whisper" >/dev/null 2>&1; then
    ok "Lyric aligner available"
  else
    warn "Lyric aligner not available (section times stay estimated)"
  fi

  # ── 6. Demucs (stems, M5) — pinned: demucs 4.0.1 needs torchaudio<2.9 (load/save APIs) ──
  if ! demucs --help >/dev/null 2>&1; then
    echo "Installing demucs (pinned, Python 3.12 + soundfile for WAV I/O)..."
    uv tool install --python 3.12 --with "torchaudio<2.9" --with soundfile demucs==4.0.1 || \
      warn "demucs install failed — stems will be unavailable until installed"
  fi
  # Re-run with --force when demucs exists but lacks soundfile (torchaudio save fails on macOS).
  if demucs --help >/dev/null 2>&1; then
    DEMUCS_PY="${HOME}/.local/share/uv/tools/demucs/bin/python3.12"
    if [[ -x "$DEMUCS_PY" ]] && ! "$DEMUCS_PY" -c "import soundfile" >/dev/null 2>&1; then
      echo "Upgrading demucs tool env (adding soundfile)..."
      uv tool install --force --python 3.12 --with "torchaudio<2.9" --with soundfile demucs==4.0.1 || \
        warn "demucs soundfile upgrade failed"
    fi
  fi
  if demucs --help >/dev/null 2>&1; then ok "demucs available"; else warn "demucs not available (stems disabled)"; fi

  # ── 6b. Basic Pitch (approximate MIDI transcription) ──
  if ! basic-pitch --help >/dev/null 2>&1; then
    echo "Installing basic-pitch (ONNX backend, pinned scipy/setuptools)..."
    uv tool install --python 3.12 --with "setuptools<81" --with onnxruntime --with "scipy==1.11.4" "basic-pitch[onnx]" || \
      warn "basic-pitch install failed — MIDI export disabled until installed"
  fi
  if basic-pitch --help >/dev/null 2>&1; then
    BP_PY="${HOME}/.local/share/uv/tools/basic-pitch/bin/python3.12"
    if [[ -x "$BP_PY" ]] && ! "$BP_PY" -c "import onnxruntime, scipy.signal; assert hasattr(scipy.signal,'gaussian')" >/dev/null 2>&1; then
      echo "Upgrading basic-pitch tool env (ONNX + scipy pin)..."
      uv tool install --force --python 3.12 --with "setuptools<81" --with onnxruntime --with "scipy==1.11.4" "basic-pitch[onnx]" || \
        warn "basic-pitch upgrade failed"
    fi
    ok "basic-pitch available"
  else
    warn "basic-pitch not available (MIDI disabled)"
  fi
fi

# ── 7. App deps + database ───────────────────────────────────────────────────
(cd "$ROOT" && pnpm install) || fail "pnpm install failed"
ok "App dependencies installed"

# DATA_DIR may be relative (resolved against the repo root, matching drizzle-kit).
(cd "$ROOT" && mkdir -p "${DATA_DIR:-./data}")
MIGRATE_OUT="$( (cd "$ROOT" && pnpm db:migrate) 2>&1 )" || {
  printf '%s\n' "$MIGRATE_OUT"
  fail "db migrate failed"
}
ok "Database migrated"

# ── 8. Optional: Ollama lyrics LLM (non-fatal; instructions only) ────────────
# Deliberately does NOT install Ollama or pull ~5 GB unprompted (DECISIONS.md).
if [[ $ENGINE -eq 0 ]]; then
  :
elif ! command -v ollama >/dev/null; then
  if [[ "$(uname -s)" == "Darwin" ]]; then
    warn "Ollama not installed — skipping lyrics LLM (optional). brew install ollama to enable."
  else
    warn "Ollama not installed — skipping lyrics LLM (optional). See https://ollama.com/download to enable."
  fi
else
  if ollama list >/dev/null 2>&1; then
    LYRICS_MODEL_WANTED="${LYRICS_MODEL:-$LYRICS_MODEL_DEFAULT}"
    if ollama list 2>/dev/null | awk '{print $1}' | grep -q "^${LYRICS_MODEL_WANTED}$"; then
      ok "Ollama + $LYRICS_MODEL_WANTED ready"
    else
      warn "Lyrics model $LYRICS_MODEL_WANTED not pulled."
      warn "Either run: ollama pull $LYRICS_MODEL_WANTED"
      warn "or point LYRICS_MODEL in .env at a model you already have (ollama list)."
    fi
  else
    warn "Ollama installed but not running — start it to enable the lyrics LLM."
  fi
fi

write_progress "done" 100 "null" "Setup finished" 0
echo
if [[ "${WAVESMITH_INSTALLER:-}" == "1" ]]; then
  # scripts/install.sh still builds the app, and says itself when Wavesmith can be started.
  ok "The parts of the app are ready. The installer is not finished yet."
else
  ok "Setup complete. Run: wavesmith start"
fi
