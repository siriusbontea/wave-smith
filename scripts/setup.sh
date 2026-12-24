#!/usr/bin/env bash
# scripts/setup.sh — idempotent environment setup for Wavesmith.
# Re-running is always safe: every step checks completeness (not mere existence)
# before acting, or is itself idempotent.
#
#   scripts/setup.sh              everything
#   scripts/setup.sh --no-engine  skip the music engine and its ~10 GB of
#                                 models (demo mode, or a hosted music service)
#   scripts/setup.sh --no-audio-tools
#                                 skip stem separation and MIDI export (~2 GB)
#
# Steps: toolchain checks → .env → engine clone+pin → engine deps (uv sync) →
# model weights → demucs → basic-pitch → app deps → db migrate → Ollama notes.
# Optional steps are non-fatal: they warn and continue.
#
# Verified on macOS / Apple Silicon. The Linux path follows the engine's own
# Linux instructions but has NOT been run on NVIDIA hardware (docs/LINUX_CUDA.md).
set -uo pipefail

WITH_ENGINE=1
WITH_AUDIO_TOOLS=1
for arg in "$@"; do
  case "$arg" in
    --no-engine) WITH_ENGINE=0 ;;
    --no-audio-tools) WITH_AUDIO_TOOLS=0 ;;
    -h | --help) sed -n '2,17p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $arg" >&2; exit 2 ;;
  esac
done

# shellcheck source=scripts/env.sh
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"
ENGINE_TAG="v0.1.8"
ENGINE_COMMIT="dce621408bee8c31b4fcf4811682eb9359e1bc94" # M0-verified (ENGINE_NOTES.md)
ENGINE_REPO="https://github.com/ace-step/ACE-Step-1.5"
LYRICS_MODEL_DEFAULT="dolphin3:8b"

ok()   { printf '✅ %s\n' "$1"; }
fail() { printf '❌ %s\n' "$1"; exit 1; }
warn() { printf '⚠️  %s\n' "$1"; }

# ── 1. Toolchain ─────────────────────────────────────────────────────────────
# Homebrew is used when present (macOS) but is not required: the installer
# (install.sh) can provide Node, pnpm and uv without it.
HAVE_BREW=0
command -v brew >/dev/null && HAVE_BREW=1

command -v git >/dev/null || fail "git missing — on macOS run: xcode-select --install; on Linux install the git package"

command -v node >/dev/null || fail "Node missing — run install.sh (it fetches Node for you), or install Node 22 or newer"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[[ "$NODE_MAJOR" -ge 22 ]] || fail "Node $(node --version) is too old — Wavesmith needs Node 22 or newer (run install.sh to get one)"
ok "Node $(node --version)"

command -v pnpm >/dev/null || fail "pnpm missing — run install.sh (it fetches pnpm for you), or: npm install -g pnpm"
ok "pnpm $(pnpm --version)"

# uv runs the engine and installs the audio tools; not needed without both.
if [[ $WITH_ENGINE -eq 1 || $WITH_AUDIO_TOOLS -eq 1 ]]; then
if ! command -v uv >/dev/null; then
  echo "Installing uv..."
  if [[ $HAVE_BREW -eq 1 ]]; then
    brew install uv || fail "uv install failed"
  else
    # uv's official installer; installs to ~/.local/bin (already on PATH here).
    curl -LsSf https://astral.sh/uv/install.sh | sh || fail "uv install failed — see https://docs.astral.sh/uv/"
  fi
fi
ok "uv $(uv --version | awk '{print $2}')"
fi

if ! command -v ffmpeg >/dev/null; then
  if [[ $HAVE_BREW -eq 1 ]]; then
    echo "Installing ffmpeg..."
    brew install ffmpeg || warn "ffmpeg install failed — MP3 downloads will be unavailable"
  else
    warn "ffmpeg not found — MP3 downloads will be unavailable until it is installed"
    if [[ "$PLATFORM" == mac-* ]]; then
      warn "  Install Homebrew from https://brew.sh, then run: brew install ffmpeg"
    else
      warn "  Debian/Ubuntu: sudo apt install ffmpeg   Fedora: sudo dnf install ffmpeg   Arch: sudo pacman -S ffmpeg"
    fi
  fi
fi
command -v ffmpeg >/dev/null && ok "ffmpeg $(ffmpeg -version 2>/dev/null | head -1 | awk '{print $3}')"

# ── 2. .env (early: later steps read DATA_DIR / ENGINE_DIR from it) ──────────
if [[ ! -f "$ROOT/.env" ]]; then
  cp "$ROOT/.env.example" "$ROOT/.env"
  ok ".env created from .env.example"
else
  ok ".env present"
fi
# Re-read: the file may have just been created.
# shellcheck source=scripts/env.sh
source "$ROOT/scripts/env.sh"

if [[ $WITH_ENGINE -eq 1 && "$PLATFORM" == "mac-intel" ]]; then
  warn "The music engine does not support Intel Macs — continuing without it."
  warn "You can still use demo mode or a hosted music service (Settings → Music engine)."
  WITH_ENGINE=0
fi

if [[ $WITH_ENGINE -eq 1 ]]; then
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
[[ -d "$ENGINE_DIR/.venv" ]] || echo "Installing engine dependencies (uv sync — several minutes, ~1.2 GB)..."
(cd "$ENGINE_DIR" && unset VIRTUAL_ENV && uv sync) || fail "uv sync failed"
ok "Engine deps in sync"

# ── 5. Model weights (~9.4 GB on first run) ──────────────────────────────────
WEIGHTS_OK=1
for f in "acestep-v15-turbo/model.safetensors" "acestep-5Hz-lm-1.7B/model.safetensors" \
         "Qwen3-Embedding-0.6B/model.safetensors" "vae/diffusion_pytorch_model.safetensors"; do
  [[ -f "$ENGINE_DIR/checkpoints/$f" ]] || WEIGHTS_OK=0
done
if [[ $WEIGHTS_OK -eq 0 ]]; then
  echo "Downloading model weights (~10 GB, one time — this is the long step)..."
  (cd "$ENGINE_DIR" && unset VIRTUAL_ENV && uv run acestep-download) || \
    fail "model download failed — if it stalls, see the direct-download fallback in docs/DECISIONS.md"
fi
ok "Model weights present"
else
  warn "Skipping the music engine (--no-engine). Add it later with: wavesmith setup"
fi

if [[ $WITH_AUDIO_TOOLS -eq 1 ]]; then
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
else
  warn "Skipping stem separation and MIDI export (--no-audio-tools)."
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
if ! command -v ollama >/dev/null; then
  warn "Ollama not installed — the local lyric writer is optional. Get it from https://ollama.com/download"
else
  if ollama list >/dev/null 2>&1; then
    LYRICS_MODEL_WANTED="${LYRICS_MODEL:-$LYRICS_MODEL_DEFAULT}"
    if ollama list 2>/dev/null | awk '{print $1}' | grep -q "^${LYRICS_MODEL_WANTED}$"; then
      ok "Ollama + $LYRICS_MODEL_WANTED ready"
    else
      warn "No lyric-writing model downloaded yet — Wavesmith's setup screen recommends one"
      warn "for this computer and downloads it with one click."
    fi
  else
    warn "Ollama installed but not running — open it to use the local lyric writer."
  fi
fi

# ── 9. Build the app (so the first start is quick) ───────────────────────────
(cd "$ROOT" && pnpm build) || fail "building the app failed"
stamp_build # so the first start does not build again
ok "App built"

echo
ok "Setup complete. Start Wavesmith with: scripts/start.sh  (or: wavesmith)"
