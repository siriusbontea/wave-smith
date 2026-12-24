#!/usr/bin/env bash
# scripts/env.sh — shared by every Wavesmith script (source it, don't run it).
#
# Sets ROOT, puts Wavesmith's own tools on PATH, loads .env, and works out
# which kind of computer this is. One place, so setup, start and dev can never
# disagree about where things are.
#
#   PATH     — <checkout>/.runtime holds a private Node + pnpm when the
#              installer had to fetch them; ~/.local/bin holds uv and the
#              audio tools it installs (GUI-launched shells often omit it).
#   .env     — the single config surface (.env.example documents it). Sourced
#              with `set -a`, so ACESTEP_* passthroughs reach the engine.
#   PLATFORM — "mac-arm" | "mac-intel" | "linux" | "other"

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

export PATH="$ROOT/.runtime/node/bin:$ROOT/.runtime/node_modules/.bin:${HOME}/.local/bin:${PATH}"

if [[ -f "$ROOT/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "$ROOT/.env"
  set +a
fi

case "$(uname -s)-$(uname -m)" in
  Darwin-arm64) PLATFORM="mac-arm" ;;
  Darwin-*) PLATFORM="mac-intel" ;;
  Linux-*) PLATFORM="linux" ;;
  *) PLATFORM="other" ;;
esac

ENGINE_DIR="${ENGINE_DIR:-$ROOT/engine/ACE-Step-1.5}"
# A relative ENGINE_DIR in .env is relative to the checkout, as the app reads it.
[[ "$ENGINE_DIR" = /* ]] || ENGINE_DIR="$ROOT/${ENGINE_DIR#./}"
APP_PORT="${PORT:-3000}"
# Pin the planning model the engine loads — without this, an un-pre-warmed lazy
# init would silently pick the 0.6B model (ENGINE_NOTES §2/§8).
ENGINE_INIT_LM_MODEL="${ENGINE_INIT_LM_MODEL:-acestep-5Hz-lm-1.7B}"

engine_installed() { [[ -d "$ENGINE_DIR/.venv" ]]; }

# Launch the engine in the foreground, bound to this computer only.
# Launched directly via `uv run acestep-api` — NOT the upstream start scripts,
# which add an interactive update prompt and a self-repair step (M0 decision).
# Apple Silicon uses the MLX backend (M0-verified); elsewhere the engine picks
# its own backend for the hardware it finds.
run_engine() {
  cd "$ENGINE_DIR" || return 1
  unset VIRTUAL_ENV
  if [[ "$PLATFORM" == "mac-arm" ]]; then
    export ACESTEP_LM_BACKEND="${ACESTEP_LM_BACKEND:-mlx}"
  fi
  ACESTEP_LM_MODEL_PATH="$ENGINE_INIT_LM_MODEL" \
    TOKENIZERS_PARALLELISM=false \
    uv run acestep-api --host 127.0.0.1 --port 8001
}

# Stop a process and everything it started (children first). Process groups
# are not enough here: pnpm and uv put their children in groups of their own.
kill_tree() {
  local pid="$1" child
  for child in $(ps -A -o pid= -o ppid= 2>/dev/null | awk -v p="$pid" '$2 == p {print $1}'); do
    kill_tree "$child"
  done
  kill -TERM "$pid" 2>/dev/null || true
}

# ── Build stamp ──────────────────────────────────────────────────────────────
# .next/wavesmith-build-stamp records which version of the code the build came
# from, so start.sh rebuilds after an update and not otherwise.
BUILD_STAMP="$ROOT/.next/wavesmith-build-stamp"
current_rev() {
  if git -C "$ROOT" rev-parse HEAD >/dev/null 2>&1; then
    # The commit, plus a fingerprint of local edits (changed and new files,
    # by content) so work in progress rebuilds too. A clean install has none.
    local paths=(app components lib public db package.json next.config.ts proxy.ts instrumentation.ts)
    printf '%s-%s' "$(git -C "$ROOT" rev-parse HEAD)" "$(
      {
        git -C "$ROOT" diff HEAD -- "${paths[@]}" 2>/dev/null
        (cd "$ROOT" && git ls-files -o --exclude-standard -z -- "${paths[@]}" 2>/dev/null | xargs -0 cksum 2>/dev/null)
      } | cksum | cut -d' ' -f1
    )"
  else
    printf 'no-git'
  fi
}
build_is_current() {
  [[ -f "$ROOT/.next/BUILD_ID" && "$(cat "$BUILD_STAMP" 2>/dev/null)" == "$(current_rev)" ]]
}
stamp_build() { current_rev > "$BUILD_STAMP"; }

# Open the app in the default browser once it answers (give up quietly after
# two minutes). Skipped when WAVESMITH_NO_OPEN=1 — the Mac app sets that,
# because it shows the app in its own window.
open_when_ready() {
  [[ "${WAVESMITH_NO_OPEN:-0}" == "1" ]] && return 0
  local url="http://127.0.0.1:$APP_PORT"
  for _ in $(seq 1 120); do
    if curl -fsS -o /dev/null "$url/api/health" 2>/dev/null; then
      if command -v open >/dev/null 2>&1; then open "$url"
      elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$url" >/dev/null 2>&1
      fi
      return 0
    fi
    sleep 1
  done
}
