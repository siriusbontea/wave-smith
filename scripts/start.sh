#!/usr/bin/env bash
# scripts/start.sh — run Wavesmith: the music engine and the app, on this
# computer only, then open it in the browser. Ctrl-C stops both.
#
# The app is built on first start and again only when the code has changed
# (WAVESMITH_REBUILD=1 forces it). Without an installed engine the app still
# starts — useful for demo mode or a hosted music service — and says so.
#
# Shared setup (PATH, .env, platform, engine launch) lives in scripts/env.sh.
set -uo pipefail
set -m # job control: each background job gets its own process group (cleanup relies on this)

# shellcheck source=scripts/env.sh
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

# ── Build when needed ────────────────────────────────────────────────────────
if [[ "${WAVESMITH_REBUILD:-0}" == "1" ]] || ! build_is_current; then
  echo "[start] preparing the app (about a minute, only after an install or update)..."
  (cd "$ROOT" && pnpm build) || { echo "[start] the app could not be prepared — see the messages above." >&2; exit 1; }
  stamp_build
fi

cleanup() {
  # PIPE too: when whatever was reading our output has gone (a closed terminal,
  # the Mac app), a plain echo here would end this script before it stopped
  # anything.
  trap '' INT TERM HUP PIPE
  [[ -n "${ENGINE_PID:-}" ]] && kill_tree "$ENGINE_PID"
  [[ -n "${APP_PID:-}" ]] && kill_tree "$APP_PID"
  echo "[start] stopped." 2>/dev/null || true
  wait 2>/dev/null
  exit 0
}
trap cleanup INT TERM HUP

if [[ "${MOCK_ENGINE:-0}" == "1" ]]; then
  echo "[start] demo mode (MOCK_ENGINE=1): a built-in sample plays instead of new music."
elif engine_installed; then
  (run_engine 2>&1 | sed 's/^/[engine] /') &
  ENGINE_PID=$!
else
  echo "[start] the music engine is not installed — starting the app without it."
  echo "[start] run scripts/setup.sh to install it."
fi

(
  cd "$ROOT"
  pnpm start --hostname 127.0.0.1 --port "$APP_PORT" 2>&1 | sed 's/^/[app]    /'
) &
APP_PID=$!

echo "[start] Wavesmith → http://127.0.0.1:$APP_PORT   (Ctrl-C to stop)"
open_when_ready &
wait
