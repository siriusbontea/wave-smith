#!/usr/bin/env bash
# scripts/setup-ui.sh — temporary page while setup.sh is downloading models.
# start | stop | status. status exits with 0 when the page is ours and running, 1 when it is
# not, and 2 when that cannot be proven. The dev server binds 127.0.0.1 only and is not the production app.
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

# Linux: this boot and the ticks since it. The clock can be corrected without changing either.
# With "clock" as $2, the start of this boot by the clock instead, as older records have it.
process_started() {
  local pid="$1" stat="" boot="" ticks=""
  if [[ -r "/proc/${pid}/stat" && -r /proc/stat ]]; then
    stat="$(cat "/proc/${pid}/stat")"
    if [[ "${2:-}" != "clock" ]]; then boot="$(cat /proc/sys/kernel/random/boot_id 2>/dev/null || true)"; fi
    if [[ -z "$boot" ]]; then boot="$(awk '/^btime / { print $2; exit }' /proc/stat)"; fi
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
    if [[ "$boot" =~ ^[0-9a-f-]+$ && "$ticks" =~ ^[0-9]+$ ]]; then
      printf '%s:%s\n' "$boot" "$ticks"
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
    # The kernel adds this when an update replaced the program while it runs.
    exe="${exe% (deleted)}"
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
    pnpm|node|nodejs|node-[0-9]*|bash|sh|dash) return 0 ;;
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

# It says what our dev server says, but the record cannot prove it: the clock was corrected since an
# older record was written, or the program behind it is not one we know (an emulator).
is_unproven_on_linux() {
  local now=""
  [[ "$PID_VALUE" =~ ^[0-9]+$ && -r "/proc/${PID_VALUE}/stat" ]] || return 1
  has_dev_server "$(process_command "$PID_VALUE")" || return 1
  now="$(process_started "$PID_VALUE")"
  [[ "$STARTED_VALUE" == "$now" ]] || [[ "$STARTED_VALUE" =~ ^[0-9]+:[0-9]+$ && "${STARTED_VALUE#*:}" == "${now#*:}" ]]
}

# The zone changed since an older record was written. It proves nothing either way:
# do not signal the process, and do not throw the record away.
stop_if_unproven() {
  if is_unproven_on_linux; then
    printf 'A setup screen may still be running (process %s), but it is not certain that it is the one of Wavesmith, so it was left alone.\nFix: if you know that it is, end it: kill %s\n' "$PID_VALUE" "$PID_VALUE" >&2
    exit 1
  fi
  is_zoneless "$STARTED_VALUE" || return 0
  [[ "$PID_VALUE" =~ ^[0-9]+$ ]] || return 0
  is_dev_server "$PID_VALUE" || return 0
  could_be_zone_offset "$STARTED_VALUE" "$PID_VALUE" || return 0
  printf 'A setup screen from an older version may still be running (process %s), so it was left alone.\nFix: change the time zone back to what it was and run the installer again. Or, if you know that it is the setup screen of Wavesmith, end it: kill %s\n' "$PID_VALUE" "$PID_VALUE" >&2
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
  elif [[ "$started" =~ ^[0-9]+:[0-9]+$ ]]; then
    now_started="$(process_started "$pid" clock)"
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
  # For a moment the new process is still a copy of this script. A record that says so is never
  # recognised again, and the page would be left running on the port Wavesmith needs.
  while [[ "$tries" -lt 50 ]]; do
    tries=$((tries + 1))
    started="$(process_started "$pid")"
    command="$(process_command "$pid")"
    if [[ -n "$started" ]] && has_dev_server "$command"; then
      break
    fi
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.1
  done
  local tmp
  tmp="$(mktemp "${PIDFILE}.XXXXXX")"
  printf '%s\n%s\n%s\n' "$pid" "$started" "$command" >"$tmp"
  mv "$tmp" "$PIDFILE"
}

# The next page, or Wavesmith itself, needs the port. The number of a group is not given to
# another one while a process is left in it, so what is still there after 10 seconds is ours.
wait_for_group() {
  local tries=0
  while kill -0 -- -"$1" 2>/dev/null; do
    if [[ "$tries" -ge 50 ]]; then
      kill -KILL -- -"$1" 2>/dev/null || true
      return 0
    fi
    tries=$((tries + 1))
    sleep 0.2
  done
}

stop_ui() {
  if read_record && is_ours "$PID_VALUE" "$STARTED_VALUE" "$COMMAND_VALUE"; then
    kill -TERM -- -"$PID_VALUE" 2>/dev/null || kill -TERM "$PID_VALUE" 2>/dev/null || true
    wait_for_group "$PID_VALUE"
  else
    stop_if_unproven
  fi
  rm -f "$PIDFILE"
}

if [[ "$ACTION" == "stop" ]]; then
  stop_ui
  exit 0
fi

if [[ "$ACTION" == "status" ]]; then
  read_record || exit 1
  if is_ours "$PID_VALUE" "$STARTED_VALUE" "$COMMAND_VALUE"; then exit 0; fi
  (stop_if_unproven) || exit 2
  exit 1
fi

mkdir -p "$STATE"
if read_record && is_ours "$PID_VALUE" "$STARTED_VALUE" "$COMMAND_VALUE"; then
  printf 'Setup screen is already running.\n'
  exit 0
fi
stop_if_unproven
rm -f "$PIDFILE"

if [[ -d "${HOME}/.local/share/wavesmith/bin" ]]; then
  export PATH="${HOME}/.local/share/wavesmith/bin:${PATH}"
fi
# shellcheck source=scripts/use-node.sh
source "$ROOT/scripts/use-node.sh"
wavesmith_need_node "$ROOT" || exit 1

cd "$ROOT"
set -m
nohup pnpm dev --hostname 127.0.0.1 --port "$PORT" >"$LOG" 2>&1 &
write_pid "$!"
disown || true
printf 'Setup screen starting at http://127.0.0.1:%s\n' "$PORT"
