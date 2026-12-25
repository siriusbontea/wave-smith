#!/usr/bin/env bash
# scripts/smoke.sh — makes one song from end to end, through the app's own API.
#
#   ./scripts/smoke.sh              the real engine: it must be running, with its models. Builds the app and
#                                   starts it on PORT (3000). The song goes into your library.
#   ./scripts/smoke.sh --demo       demo mode: no engine and no model. Uses the build that is there, its own
#                                   temporary library, and port 3190, or SMOKE_PORT.
#   ./scripts/smoke.sh --app URL    an app that is running already, in either mode. Starts and stops nothing.
#
# Proven on 2026-12-24 in demo mode, with --demo and with --app: the app starts, the request guard lets the requests through and
# refuses one without Wavesmith's header, the job ends, and the sound file answers a range request. NOT proven
# since the guard was added: a run with the real engine.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
# shellcheck source=scripts/use-node.sh
source "$ROOT/scripts/use-node.sh"
wavesmith_need_node "$ROOT"

stop() { echo "❌ $1" >&2; exit 1; }

MODE=real
case "${1:-}" in
  "") ;;
  --demo) MODE=demo ;;
  --app) MODE=app; APP="${2:-}"; [[ "$APP" == http://* ]] || stop "Give the address, for example: --app http://127.0.0.1:3000" ;;
  *) stop "Unknown option: $1. There are --demo and --app URL." ;;
esac

# $1 a JavaScript expression over the answer `d`. Reads JSON from stdin.
json() { node -e 'const d = JSON.parse(require("node:fs").readFileSync(0, "utf8")); console.log(eval(process.argv[1]) ?? "")' "$1"; }
# The guard wants all three: JSON, Wavesmith's own header, and the page's own origin (lib/phone/access.ts).
post() { curl -sS -X POST "$APP$1" -H 'Content-Type: application/json' -H 'x-wavesmith-request: 1' -H "Origin: $APP" -d "$2" "${@:3}"; }

APP_PID=""
WORK=""
cleanup() {
  if [[ -n "$APP_PID" ]]; then kill "$APP_PID" 2>/dev/null || true; wait "$APP_PID" 2>/dev/null || true; fi
  if [[ -n "$WORK" ]]; then rm -rf "$WORK"; fi
}
trap cleanup EXIT

if [[ "$MODE" != app ]]; then
  if [[ "$MODE" == demo ]]; then
    export MOCK_ENGINE=1
    [[ -f .next/BUILD_ID ]] || pnpm build
    WORK="$(mktemp -d "${TMPDIR:-/tmp}/wavesmith-smoke.XXXXXX")"
    export DATA_DIR="$WORK"
    PORT="${SMOKE_PORT:-3190}"
  else
    wavesmith_env "$ROOT" production
    export MOCK_ENGINE=0
    PORT="${PORT:-3000}"
    ENGINE_URL="${ENGINE_URL:-http://127.0.0.1:8001}"
    echo "==> The engine answers"
    curl -sf "$ENGINE_URL/health" >/dev/null || stop "The engine is not there: $ENGINE_URL"
    pnpm build
  fi
  APP="http://127.0.0.1:$PORT"
  if curl -s -o /dev/null --max-time 5 "$APP"; then stop "Something is already using port $PORT. To test an app that is running: --app $APP"; fi
  echo "==> Starting the app at $APP"
  node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port "$PORT" &
  APP_PID=$!
fi

echo "==> The app answers"
HEALTH=""
for _ in $(seq 1 60); do
  HEALTH="$(curl -sf --max-time 10 "$APP/api/health" || true)"
  if [[ "$HEALTH" == *'"app":"ok"'* ]]; then break; fi
  if [[ -n "$APP_PID" ]] && ! kill -0 "$APP_PID" 2>/dev/null; then stop "The app stopped while starting."; fi
  sleep 1
done
[[ "$HEALTH" == *'"app":"ok"'* ]] || stop "The app gives no answer at $APP"
DEMO="$(json 'd.mockEngine' <<<"$HEALTH")"

echo "==> The guard refuses a request without Wavesmith's header"
CODE="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$APP/api/generate" -H 'Content-Type: application/json' -d '{}')"
[[ "$CODE" == 403 ]] || stop "It answered $CODE, not 403."

echo "==> Forging a short song"
REPLY="$(post /api/generate '{"prompt":"smoke test jingle","variations":1,"durationS":15}' -w '\n%{http_code}')"
[[ "${REPLY##*$'\n'}" == 202 ]] || stop "The request was not accepted: $REPLY"
JOB_ID="$(json 'd.jobId' <<<"${REPLY%$'\n'*}")"

echo "==> Waiting for job $JOB_ID"
STATUS=""
for _ in $(seq 1 900); do
  JOB="$(curl -sf "$APP/api/jobs" | json "JSON.stringify(d.jobs.find((j) => j.id === '$JOB_ID') ?? {})")"
  STATUS="$(json 'd.status' <<<"$JOB")"
  if [[ "$STATUS" == succeeded || "$STATUS" == failed ]]; then break; fi
  sleep 1
done
[[ "$STATUS" == succeeded ]] || stop "The job did not succeed: ${STATUS:-not found}. $(json 'd.error' <<<"$JOB")"
SONG_ID="$(json 'd.result.songIds[0]' <<<"$JOB")"

echo "==> Part of the sound file (206)"
FILE="$(curl -sf "$APP/api/songs/$SONG_ID" | json 'd.audioPath')"
CODE="$(curl -s -H 'Range: bytes=0-99' -o /dev/null -w '%{http_code}' "$APP/api/audio/$FILE")"
[[ "$CODE" == 206 ]] || stop "The sound file answered $CODE, not 206."

if [[ "$DEMO" == true ]]; then
  echo "✅ smoke.sh passed in demo mode. The song is the sample clip: nothing was proven about the music engine."
else
  echo "✅ smoke.sh passed with the music engine."
fi
