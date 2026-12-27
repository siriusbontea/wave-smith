#!/usr/bin/env bash
# scripts/dev.sh — start the engine + Next.js dev server concurrently with
# prefixed logs. Ctrl-C (or SIGTERM from a supervisor) stops both, including
# grandchildren. The app and the engine bind 127.0.0.1 only. Phone access, if
# you turn it on in Settings, listens on the Tailscale address (see
# docs/PHONE.md). Do not point the engine at a LAN address.
#
# The engine is launched directly via `uv run acestep-api` — NOT via the
# upstream start_api_server_macos.sh, which adds an interactive update-check
# prompt and a pip self-repair step (wrong for unattended use; M0 decision).
set -uo pipefail
set -m # job control: each background job gets its own process group (cleanup relies on this)

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# uv-installed CLIs (demucs) live here; GUI-launched shells often omit it.
export PATH="${HOME}/.local/bin:${PATH}"
# Linux: the installer keeps Node, pnpm and uv here.
if [[ -d "${HOME}/.local/share/wavesmith/bin" ]]; then
  export PATH="${HOME}/.local/share/wavesmith/bin:${PATH}"
fi
# shellcheck source=scripts/use-node.sh
source "$ROOT/scripts/use-node.sh"
wavesmith_need_node "$ROOT" || exit 1

# .env is the single config surface (.env.example documents it). It is read as
# the app reads it, and everything is exported — ACESTEP_* passthroughs reach the engine launch.
wavesmith_env "$ROOT" development || exit 1

ENGINE_DIR="${ENGINE_DIR:-$ROOT/engine/ACE-Step-1.5}"
APP_PORT="${PORT:-3000}"
# Pin the LM the engine loads — without this, an un-pre-warmed lazy init would
# silently pick the 0.6B model (ENGINE_NOTES §2/§8).
ENGINE_INIT_LM_MODEL="${ENGINE_INIT_LM_MODEL:-acestep-5Hz-lm-1.7B}"
# Do not set ACESTEP_CONFIG_PATH2. A second slot would keep turbo and base
# resident together. Extend swaps slot 1, then swaps back (ENGINE_NOTES §11).

# The same rule as cli/engine-installed.ts.
if [[ ! -e "$ENGINE_DIR/.venv/bin/acestep-api" ]]; then
  echo "The music engine is not installed. Run the installer again: cd $(printf '%q' "$ROOT") && ./scripts/install.sh" >&2
  exit 1
fi

cleanup() {
  trap '' INT TERM
  echo
  echo "[dev] shutting down..."
  # Negative PIDs kill each job's entire process group (uv/python, node, sed).
  [[ -n "${ENGINE_PID:-}" ]] && kill -TERM -- -"$ENGINE_PID" 2>/dev/null
  [[ -n "${APP_PID:-}" ]] && kill -TERM -- -"$APP_PID" 2>/dev/null
  wait 2>/dev/null
  exit 0
}
trap cleanup INT TERM

# ── Engine (MLX backend, localhost only) ─────────────────────────────────────
(
  cd "$ENGINE_DIR"
  unset VIRTUAL_ENV
  # MLX is Apple's. Elsewhere the engine picks its own, or takes the one in .env.
  if [[ "$(uname -s)" == "Darwin" ]]; then export ACESTEP_LM_BACKEND=mlx; fi
  ACESTEP_LM_MODEL_PATH="$ENGINE_INIT_LM_MODEL" \
    TOKENIZERS_PARALLELISM=false \
    uv run acestep-api --host 127.0.0.1 --port 8001 2>&1 | sed 's/^/[engine] /'
) &
ENGINE_PID=$!

# ── App ──────────────────────────────────────────────────────────────────────
(
  cd "$ROOT"
  # So that the app can tell an engine that is not up yet from one that is not running.
  export WAVESMITH_ENGINE_PID="$ENGINE_PID"
  pnpm dev --hostname 127.0.0.1 --port "$APP_PORT" 2>&1 | sed 's/^/[app]    /'
) &
APP_PID=$!

echo "[dev] engine → http://127.0.0.1:8001  |  app → http://127.0.0.1:$APP_PORT"
echo "[dev] engine loads models on first use (~45 s with weights on disk; the app pre-warms it)"
wait
