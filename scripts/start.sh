#!/usr/bin/env bash
# scripts/start.sh — production build + start (engine + app), localhost only.
# Phone access, when turned on in Settings, listens on the Tailscale address. See docs/PHONE.md.
# Same process supervision as dev.sh but with `next build && next start`.
set -uo pipefail
set -m # job control: each background job gets its own process group (cleanup relies on this)

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

# Linux: the installer keeps Node, pnpm and uv here.
if [[ -d "${HOME}/.local/share/wavesmith/bin" ]]; then
  export PATH="${HOME}/.local/share/wavesmith/bin:${PATH}"
fi
# shellcheck source=scripts/use-node.sh
source "$ROOT/scripts/use-node.sh"
wavesmith_need_node "$ROOT" || exit 1

wavesmith_env "$ROOT" production || exit 1

ENGINE_DIR="${ENGINE_DIR:-$ROOT/engine/ACE-Step-1.5}"
APP_PORT="${PORT:-3000}"
ENGINE_INIT_LM_MODEL="${ENGINE_INIT_LM_MODEL:-acestep-5Hz-lm-1.7B}"

# The same rule as cli/engine-installed.ts.
if [[ ! -e "$ENGINE_DIR/.venv/bin/acestep-api" ]]; then
  echo "The music engine is not installed. Run the installer again: cd $(printf '%q' "$ROOT") && ./scripts/install.sh" >&2
  exit 1
fi

echo "[start] building app..."
(cd "$ROOT" && pnpm build) || exit 1

cleanup() {
  trap '' INT TERM
  echo
  echo "[start] shutting down..."
  [[ -n "${ENGINE_PID:-}" ]] && kill -TERM -- -"$ENGINE_PID" 2>/dev/null
  [[ -n "${APP_PID:-}" ]] && kill -TERM -- -"$APP_PID" 2>/dev/null
  wait 2>/dev/null
  exit 0
}
trap cleanup INT TERM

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

(
  cd "$ROOT"
  # So that the app can tell an engine that is not up yet from one that is not running.
  export WAVESMITH_ENGINE_PID="$ENGINE_PID"
  pnpm start --hostname 127.0.0.1 --port "$APP_PORT" 2>&1 | sed 's/^/[app]    /'
) &
APP_PID=$!

echo "[start] engine → http://127.0.0.1:8001  |  app → http://127.0.0.1:$APP_PORT"
wait
