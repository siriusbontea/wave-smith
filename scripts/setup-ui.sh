#!/usr/bin/env bash
# scripts/setup-ui.sh — temporary page while setup.sh is downloading models.
# start | stop. The dev server binds 127.0.0.1 only and is not the production app.
# A pid file is trusted only when the command and the start time still match.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ACTION="${1:-start}"
PORT="${PORT:-3000}"
if [[ "$(uname -s)" == "Darwin" ]]; then
  STATE="${WAVESMITH_STATE_DIR:-${HOME}/Library/Application Support/Wavesmith}"
else
  STATE="${WAVESMITH_STATE_DIR:-${XDG_STATE_HOME:-${HOME}/.local/state}/wavesmith}"
fi
PIDFILE="$STATE/setup-ui.pid"
LOG="$STATE/setup-ui.log"

process_started() {
  local pid="$1" stat="" btime="" ticks=""
  if [[ -r "/proc/${pid}/stat" && -r /proc/stat ]]; then
    stat="$(cat "/proc/${pid}/stat")"
    btime="$(awk '/^btime / { print $2; exit }' /proc/stat)"
    ticks="$(awk '
      {
        n = 0
        s = $0
        while (match(s, /)/)) {
          n += RSTART
          s = substr(s, RSTART + 1)
        }
        if (n == 0) exit
        rest = substr($0, n + 1)
        sub(/^[[:space:]]+/, "", rest)
        split(rest, f, /[[:space:]]+/)
        print f[20]
      }
    ' <<<"$stat")"
    if [[ "$btime" =~ ^[0-9]+$ && "$ticks" =~ ^[0-9]+$ ]]; then
      printf '%s:%s\n' "$btime" "$ticks"
      return
    fi
  fi
  # UTC, so a laptop that changes time zone still reads the same text.
  started_in_zone "$pid" UTC | sed 's/$/ UTC/'
}

started_in_zone() {
  if [[ -n "${2:-}" ]]; then local -x TZ="$2"; fi
  LC_ALL=C ps -o lstart= -p "$1" 2>/dev/null | sed 's/^[[:space:]]*//;s/[[:space:]]*$//'
}

process_command() {
  if [[ -r "/proc/$1/cmdline" ]]; then
    tr '\0' ' ' <"/proc/$1/cmdline" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//'
    return
  fi
  LC_ALL=C ps -o args= -p "$1" 2>/dev/null | sed 's/^[[:space:]]*//;s/[[:space:]]*$//'
}

process_exe() {
  local exe=""
  if [[ -L "/proc/$1/exe" ]]; then
    exe="$(readlink "/proc/$1/exe" 2>/dev/null || true)"
  fi
  if [[ -z "$exe" ]]; then
    exe="$(LC_ALL=C ps -o comm= -p "$1" 2>/dev/null | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')"
  fi
  basename "$exe"
}

# pnpm and dev must be their own words, or pnpm must be the program path. A renamed sleep does not match.
has_dev_server() {
  local rest="$1" word="" ok_pnpm=1 ok_dev=1
  while [[ "$rest" == *" "* ]]; do
    word="${rest%% *}"
    rest="${rest#* }"
    if [[ "$word" == "pnpm" || "$word" == */pnpm ]]; then ok_pnpm=0; fi
    if [[ "$word" == "dev" ]]; then ok_dev=0; fi
  done
  word="$rest"
  if [[ "$word" == "pnpm" || "$word" == */pnpm ]]; then ok_pnpm=0; fi
  if [[ "$word" == "dev" ]]; then ok_dev=0; fi
  [[ "$ok_pnpm" -eq 0 && "$ok_dev" -eq 0 ]]
}

exe_is_dev_server() {
  case "$1" in
    pnpm|node|bash|sh|dash) return 0 ;;
    *) return 1 ;;
  esac
}

is_dev_server() {
  exe_is_dev_server "$(process_exe "$1")" && has_dev_server "$(process_command "$1")"
}

# Older records hold local time with no zone.
is_zoneless() {
  [[ "$1" =~ ^[A-Z][a-z][a-z]\ [A-Z][a-z][a-z]\ +[0-9]+\ [0-9:]+\ [0-9]{4}$ ]]
}

# Seconds since 1970 for zoneless text read as UTC. BSD date, then GNU date.
utc_seconds() {
  LC_ALL=C date -j -u -f '%a %b %e %T %Y' "$1" +%s 2>/dev/null || LC_ALL=C date -u -d "$1" +%s 2>/dev/null
}

# Read as UTC, zoneless text is off by its zone: a quarter-hour step from -12 to +14 hours.
# Any other gap is a different process. This only rules one out. It never allows a signal.
could_be_zone_offset() {
  local recorded="" real="" gap=0
  recorded="$(utc_seconds "$1")" || return 0
  real="$(utc_seconds "$(started_in_zone "$2" UTC)")" || return 0
  gap=$((recorded - real))
  [[ $((gap % 900)) -eq 0 && "$gap" -ge -43200 && "$gap" -le 50400 ]]
}

# The zone changed since an older record was written. It proves nothing either way:
# do not signal the process, and do not throw the record away.
stop_if_unproven() {
  is_zoneless "$STARTED_VALUE" || return 0
  [[ "$PID_VALUE" =~ ^[0-9]+$ ]] || return 0
  is_dev_server "$PID_VALUE" || return 0
  could_be_zone_offset "$STARTED_VALUE" "$PID_VALUE" || return 0
  printf 'A setup screen from an older version may still be running (process %s), so it was left alone.\nFix: change the time zone back to what it was and run the installer again, or restart this computer.\n' "$PID_VALUE" >&2
  exit 1
}

# A reused pid, or a pid we did not start, does not match. Do not signal it.
is_ours() {
  local pid="$1" started="$2" recorded="$3"
  [[ "$pid" =~ ^[0-9]+$ ]] || return 1
  [[ -n "$started" && -n "$recorded" ]] || return 1
  local now_started now_cmd
  now_started="$(process_started "$pid")"
  now_cmd="$(process_command "$pid")"
  if is_zoneless "$started" && [[ ! -r "/proc/${pid}/stat" ]]; then
    now_started="$(started_in_zone "$pid")"
  fi
  [[ -n "$now_started" && "$now_started" == "$started" ]] || return 1
  is_dev_server "$pid" || return 1
  if [[ "$now_cmd" == "$recorded" ]]; then
    return 0
  fi
  # pnpm may re-exec and keep the same start time. The new command still has to be our dev server.
  has_dev_server "$recorded"
}

read_record() {
  PID_VALUE=""
  STARTED_VALUE=""
  COMMAND_VALUE=""
  [[ -f "$PIDFILE" ]] || return 1
  PID_VALUE="$(sed -n '1p' "$PIDFILE")"
  STARTED_VALUE="$(sed -n '2p' "$PIDFILE")"
  COMMAND_VALUE="$(sed -n '3p' "$PIDFILE")"
}

write_pid() {
  local pid="$1"
  local started="" command="" tries=0
  while [[ "$tries" -lt 5 ]]; do
    tries=$((tries + 1))
    started="$(process_started "$pid")"
    command="$(process_command "$pid")"
    if [[ -n "$started" && -n "$command" ]]; then
      break
    fi
    sleep 0.1
  done
  local tmp
  tmp="$(mktemp "${PIDFILE}.XXXXXX")"
  printf '%s\n%s\n%s\n' "$pid" "$started" "$command" >"$tmp"
  mv "$tmp" "$PIDFILE"
}

stop_ui() {
  if read_record && is_ours "$PID_VALUE" "$STARTED_VALUE" "$COMMAND_VALUE"; then
    kill -TERM -- -"$PID_VALUE" 2>/dev/null || kill -TERM "$PID_VALUE" 2>/dev/null || true
  else
    stop_if_unproven
  fi
  rm -f "$PIDFILE"
}

if [[ "$ACTION" == "stop" ]]; then
  stop_ui
  exit 0
fi

mkdir -p "$STATE"
if read_record && is_ours "$PID_VALUE" "$STARTED_VALUE" "$COMMAND_VALUE"; then
  printf 'Setup screen is already running.\n'
  exit 0
fi
stop_if_unproven
rm -f "$PIDFILE"

cd "$ROOT"
set -m
nohup pnpm dev --hostname 127.0.0.1 --port "$PORT" >"$LOG" 2>&1 &
write_pid "$!"
disown || true
printf 'Setup screen starting at http://127.0.0.1:%s\n' "$PORT"
