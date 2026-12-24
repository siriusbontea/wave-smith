#!/usr/bin/env bash
# scripts/dev.sh — start the engine + Next.js dev server concurrently with
# prefixed logs. Ctrl-C (or SIGTERM from a supervisor) stops both, including
# grandchildren. Both servers bind 127.0.0.1 ONLY — Wavesmith is local-first
# and must never listen on LAN interfaces.
#
# Shared setup (PATH, .env, platform, engine launch) lives in scripts/env.sh.
set -uo pipefail
set -m # job control: each background job gets its own process group (cleanup relies on this)

# shellcheck source=scripts/env.sh
source "$(dirname "${BASH_SOURCE[0]}")/env.sh"

if ! engine_installed && [[ "${MOCK_ENGINE:-0}" != "1" ]]; then
  echo "Engine not set up — run scripts/setup.sh first (or set MOCK_ENGINE=1 in .env for demo mode)." >&2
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

if engine_installed && [[ "${MOCK_ENGINE:-0}" != "1" ]]; then
  (run_engine 2>&1 | sed 's/^/[engine] /') &
  ENGINE_PID=$!
fi

(
  cd "$ROOT"
  pnpm dev --hostname 127.0.0.1 --port "$APP_PORT" 2>&1 | sed 's/^/[app]    /'
) &
APP_PID=$!

echo "[dev] engine → http://127.0.0.1:8001  |  app → http://127.0.0.1:$APP_PORT"
echo "[dev] engine loads models on first use (~45 s with weights on disk; the app pre-warms it)"
wait
