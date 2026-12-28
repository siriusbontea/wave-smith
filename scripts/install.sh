#!/usr/bin/env bash
# scripts/install.sh — one command for a Mac, or for Linux (Debian and Ubuntu first).
# Safe to re-run. Each step says what it is doing.
#
#   ./scripts/install.sh           the app, the music engine and its models
#   ./scripts/install.sh --demo    the app only, in demo mode: no engine, no 15 GB of models
#
# Which folder: WAVESMITH_HOME when it is set, else the copy this file is in, else ~/Wavesmith.
# A copy installed with --demo stays one until MOCK_ENGINE=1 is deleted from its .env.
# WAVESMITH_REPO names another git address to install from.
#
# The body is inside main and runs only from the last line, so a short download does nothing.
# On a Mac, the only remote script this runs is the official Homebrew installer, pinned to a commit.
# That one needs an administrator's password. macOS asks for it in the terminal, before it starts.
# On Linux it runs no remote script. Node, pnpm and uv go into ~/.local/share/wavesmith, each
# checked against a SHA before it is used. What that proves is in docs/LINUX_CUDA.md.
#
# Homebrew pin: 7986efac25016e41eed7e471666140c06f9d97cf
# When that installer changes, look up the new commit at
# https://github.com/Homebrew/install/commits/master and update the SHA below
# in the same edit as the curl line.
set -euo pipefail

DEST=""
progress=""
tmp=""

# Linux only. pnpm: one file for every processor. The sum is npm's own, in hex:
#   npm view pnpm@<version> dist.integrity
# uv: the sums are in the .sha256 files beside each release on GitHub.
PNPM_VERSION="11.29.1"
PNPM_SHA512="c13adfdbf6ba9addb9714ca4dc9538819d49c16ed3f142ff1d509c259df825378f6884aa6c673b0c67ded5d08e7ca5e052393a4d638f72ef3981472989836c73"
UV_VERSION="0.14.0"
UV_SHA256_AARCH64="8c02faed8eca1fba99194a9ee56c4795ff78d894bb28559cc2898257d7a88fef"
UV_SHA256_X86_64="5ef099434875a9c9178db4c6d058b829f9b0619aaf9258ee38dec848acc216b9"

# WAVESMITH_DF_BEGIN
# Available is the field before the Capacity percentage, so a filesystem name
# with a space does not shift the column. df -P keeps one line per filesystem.
free_kb_from_df() {
  awk '
    NR > 1 {
      for (i = NF; i >= 1; i--) {
        if ($i ~ /^[0-9]+%$/) {
          if (i > 1) print $(i - 1)
          exit
        }
      }
    }
  '
}
# WAVESMITH_DF_END

# WAVESMITH_DEST_BEGIN
is_wavesmith_copy() {
  [[ -f "$1/scripts/setup.sh" && -f "$1/cli/main.ts" ]] && grep -q '"name": "wavesmith"' "$1/package.json" 2>/dev/null
}

# Sets DEST. $1 is this file, or empty when it is piped into bash.
# A copy without .git (a downloaded ZIP) counts too: the app names that folder when it
# says to run the installer again.
choose_dest() {
  local here=""
  if [[ -n "${1:-}" && -f "$1" ]]; then
    here="$(cd "$(dirname "$1")/.." && pwd)"
    if [[ ! ( -f "$here/scripts/setup.sh" && -d "$here/.git" ) ]] && ! is_wavesmith_copy "$here"; then
      here=""
    fi
  fi
  DEST="${WAVESMITH_HOME:-${here:-${HOME}/Wavesmith}}"
  if [[ "$DEST" != /* ]]; then
    local whole="$PWD/$DEST"
    # shellcheck disable=SC2088
    if [[ "$DEST" == "~" || "$DEST" == "~/"* ]]; then whole="${HOME}${DEST#\~}"; fi
    printf '❌ WAVESMITH_HOME is %s. Write the whole path of the folder, from the first /, for example:\n     WAVESMITH_HOME=%q\nNothing was changed.\n' "$DEST" "$whole" >&2
    return 1
  fi
  while [[ "$DEST" == ?*/ ]]; do DEST="${DEST%/}"; done
  if [[ -n "$here" && "$DEST" != "$here" ]]; then
    printf '   WAVESMITH_HOME is set, so this works on %s, not on %s.\n' "$DEST" "$here"
  fi
}

# The real place of a path. The last parts may not exist yet.
real_place() {
  local dir="$1" rest=""
  if [[ "$dir" != /* ]]; then dir="$PWD/$dir"; fi
  while [[ "$dir" == ?*/ ]]; do dir="${dir%/}"; done
  # Each turn takes a part away, and what is left in the end is /, which is a folder.
  while [[ ! -d "$dir" ]]; do
    rest="/${dir##*/}$rest"
    dir="${dir%/*}"
    dir="${dir:-/}"
  done
  dir="$(cd "$dir" && pwd -P)"
  printf '%s%s\n' "${dir%/}" "$rest"
}

# DATA_DIR or ENGINE_DIR ($1) as a whole path. The copy's own reader of .env knows it, once there is
# a copy and a Node. Before that, only the environment can say it. $2 is the usual folder.
configured_dir() {
  if [[ -f "$DEST/cli/env-shell.ts" ]] && wavesmith_path && wavesmith_use_node; then
    node --disable-warning=ExperimentalWarning --experimental-strip-types "$DEST/cli/env-shell.ts" production "$DEST" "$1"
    return
  fi
  local value="${!1:-$2}"
  if [[ "$value" != /* ]]; then value="$DEST/${value#./}"; fi
  printf '%s\n' "$value"
}

# Linux. The installer's tools and the log have folders of their own, which uninstall cleans up. Says what
# is wrong, and returns 0, when Wavesmith itself, its songs or its engine are to be in one of them.
in_own_folder() {
  local what place own
  for what in "" DATA_DIR ENGINE_DIR; do
    case "$what" in
      "") place="$DEST" ;;
      DATA_DIR) place="$(configured_dir DATA_DIR data 2>&1)" ;;
      ENGINE_DIR) place="$(configured_dir ENGINE_DIR engine/ACE-Step-1.5 2>&1)" ;;
    esac || { printf '%s\n' "$place"; return 0; }
    for own in "${HOME}/.local/share/wavesmith" "${WAVESMITH_STATE_DIR:-${XDG_STATE_HOME:-${HOME}/.local/state}/wavesmith}"; do
      if [[ "$(real_place "$place")/" == "$(real_place "$own")/"* ]]; then
        printf '%s is in %s. That folder is for the tools and the log of Wavesmith, and uninstall removes Wavesmith'"'"'s own files in it. ' "$place" "$own"
        if [[ -z "$what" ]]; then
          printf 'Move this copy of Wavesmith to another folder, for example ~/Wavesmith, and run the installer there.\n'
        else
          printf 'Move that folder, if it is there already, to for example ~/Wavesmith-files. Change %s in %s to the new place, then run the installer again.\n' "$what" "$DEST/.env"
        fi
        return 0
      fi
    done
  done
  return 1
}

# How the copy in DEST is: running, older, partly, unsure, updating or stopped. RUNNING_PORT is its port,
# when it says so. A stopped one names the usual port.
RUNNING_PORT=""
# What would be lost if it was stopped: song, setup, download or busy. "?" when this copy does not say.
RUNNING_BUSY="?"
copy_state() {
  local answer
  COPY_STATE="stopped"
  RUNNING_PORT=""
  RUNNING_BUSY="?"
  [[ -d "$DEST/node_modules" && -x "$DEST/scripts/wavesmith" ]] || return 0
  answer="$("$DEST/scripts/wavesmith" status --json 2>/dev/null </dev/null || true)"
  if [[ "$answer" =~ \"state\":\"([a-z]+)\" ]]; then
    COPY_STATE="${BASH_REMATCH[1]}"
    if [[ "$answer" =~ \"port\":([0-9]+) ]]; then RUNNING_PORT="${BASH_REMATCH[1]}"; fi
    if [[ "$answer" =~ \"busy\":(null|\"([a-z-]+)\") ]]; then RUNNING_BUSY="${BASH_REMATCH[2]}"; fi
    return 0
  fi
  # A command from before --json. It can say this in words only.
  answer="$("$DEST/scripts/wavesmith" status 2>/dev/null </dev/null || true)"
  if [[ "$answer" =~ App\ +http://127\.0\.0\.1:([0-9]+) ]]; then RUNNING_PORT="${BASH_REMATCH[1]}"; fi
  case "$answer" in
    "Wavesmith is running."* | "An older Wavesmith is running."*) COPY_STATE="running" ;;
    *"may still be running"* | *"the record of it is gone"*) COPY_STATE="unsure" ;;
  esac
}

# The installer changes the files that a running copy is using, so it ends that copy first, with the copy's
# own command. WAS_RUNNING is 1 afterwards, and START_PORT is where it was. It is left alone while it makes
# a song. When it could not be stopped, prints why and returns 1.
# A run that fails after the stop leaves the port in the state folder, for the next one to name.
WAS_RUNNING=0
START_PORT=""
START_LINE="wavesmith start"
port_file() {
  local state="${HOME}/Library/Application Support/Wavesmith"
  if [[ "$(uname -s)" != "Darwin" ]]; then state="${XDG_STATE_HOME:-${HOME}/.local/state}/wavesmith"; fi
  printf '%s/installer-port' "${WAVESMITH_STATE_DIR:-$state}"
}
use_port() {
  START_PORT="$1"
  START_LINE="wavesmith start"
  if [[ -n "$1" && "$1" != "3000" ]]; then START_LINE="PORT=$1 wavesmith start"; fi
}
stop_running() {
  local said before port jobs
  copy_state
  before="$COPY_STATE"
  port="$RUNNING_PORT"
  if [[ "$COPY_STATE" == "stopped" ]]; then return 0; fi
  if [[ "$COPY_STATE" == "updating" ]]; then
    printf '❌ Wavesmith is being updated right now. Wait until that is done, then run the installer again.\n' >&2
    return 1
  fi
  case "$RUNNING_BUSY" in
    download) printf '❌ Wavesmith is downloading a model right now, so it was left running. When the download is done, run the installer again.\n' >&2; return 1 ;;
    setup) printf '❌ Another installation of Wavesmith is under way, so this one ended. When that one is done, run the installer again if something is missing.\n' >&2; return 1 ;;
    busy)
      printf '❌ Wavesmith is busy and does not answer, so it was left running. Wait a moment, then run the installer again.\n   If it stays like this, type wavesmith stop first.\n' >&2
      return 1
      ;;
  esac
  # An older copy does not say. Without an answer it goes on, as wavesmith start does.
  jobs=""
  if [[ "$RUNNING_BUSY" == "song" ]]; then
    jobs='"status":"running"'
  elif [[ "$RUNNING_BUSY" == "?" && "$COPY_STATE" != "unsure" && -n "$port" ]]; then
    jobs="$(curl -fsS --noproxy '*' --max-time 6 "http://127.0.0.1:${port}/api/jobs" 2>/dev/null || true)"
  fi
  if [[ "$jobs" =~ \"status\":\"(running|queued)\" ]]; then
    printf '❌ Wavesmith is making a song right now, so it was left running. When the song is done, run the installer again.\n   To end it now, and lose that song, type wavesmith stop first.\n' >&2
    return 1
  fi
  printf '\n==> Stopping Wavesmith\n'
  if said="$("$DEST/scripts/wavesmith" stop 2>&1 </dev/null)"; then
    copy_state
    if [[ "$COPY_STATE" == "stopped" ]]; then
      if [[ "$before" != "unsure" ]]; then
        WAS_RUNNING=1
        use_port "$port"
        if [[ -n "$port" ]]; then
          mkdir -p "$(dirname "$(port_file)")" && printf '%s\n' "$port" >"$(port_file)" || true
        fi
        printf '   It is started again at the end. Your songs stay where they are.\n'
      fi
      return 0
    fi
  fi
  printf '%s\n' "$said" >&2
  if [[ "$before" == "unsure" ]]; then
    printf '❌ It is not certain whether this Wavesmith is running, so its files were left as they are. Do what the lines above say, then run the installer again.\n' >&2
    return 1
  fi
  printf '❌ Wavesmith is running and could not be stopped, so its files were left as they are. Do what the lines above say, then run the installer again.\n' >&2
  return 1
}

# A person can answer. When this file is piped into bash, stdin is not the terminal.
has_terminal() { { : </dev/tty; } 2>/dev/null; }

# Installed with --demo, and MOCK_ENGINE=1 is still there. One set by hand does not count.
DEMO_NOTE="# Demo mode, set by the installer. To use a music engine, delete the next line."
keeps_demo() {
  [[ -f "$1" ]] && grep -qxF "$DEMO_NOTE" "$1" && [[ "$(grep '^MOCK_ENGINE=' "$1" | tail -1)" == "MOCK_ENGINE=1" ]]
}

set_demo() {
  local kept
  kept="$(grep -vxF "$DEMO_NOTE" "$1" | grep -v '^MOCK_ENGINE=' || true)"
  printf '%s\n\n%s\nMOCK_ENGINE=1\n' "$kept" "$DEMO_NOTE" >"$1"
}
# WAVESMITH_DEST_END

# WAVESMITH_BREW_BEGIN
# Where Homebrew puts itself: Apple silicon, then Intel.
BREW_PLACES=(/opt/homebrew/bin/brew /usr/local/bin/brew)

# Puts Homebrew on PATH. Returns 1 when there is none.
find_brew() {
  local place
  if command -v brew >/dev/null 2>&1; then return 0; fi
  for place in "${BREW_PLACES[@]}"; do
    if [[ -x "$place" ]]; then
      eval "$("$place" shellenv)"
      return 0
    fi
  done
  return 1
}

# Homebrew's installer uses sudo, and as it is run here it never asks for the password itself. So the
# question comes first, with the reason, and from the terminal: stdin may be this file.
install_brew() {
  # Pinned commit, not HEAD. See the note at the top of this file.
  local homebrew_sha="7986efac25016e41eed7e471666140c06f9d97cf"
  local url="https://raw.githubusercontent.com/Homebrew/install/${homebrew_sha}/install.sh"
  local own_line="/bin/bash -c \"\$(curl -fsSL ${url})\""
  local asked=0 script keep status=0
  if ! sudo -n true >/dev/null 2>&1; then
    if [[ " $(id -Gn) " != *" admin "* ]]; then
      printf '❌ Wavesmith needs Homebrew, which is not on this Mac, and only an administrator can install it. This account is not one.\n' >&2
      printf '   Log in to this Mac with an administrator account and run the Wavesmith installer there.\n' >&2
      printf '   Or let an administrator make this account one (System Settings, Users & Groups), log out and in again, and run it here.\nNothing was changed.\n' >&2
      return 1
    fi
    if ! { : </dev/tty; } 2>/dev/null; then
      printf '❌ Wavesmith needs Homebrew, which is not on this Mac. Installing it needs the password of this Mac, and there is no terminal here to ask in.\n' >&2
      printf '   Open Terminal, paste this line and press Return. It is Homebrew'"'"'s own installer:\n\n     %s\n\n' "$own_line" >&2
      printf '   Then run the Wavesmith installer again.\nNothing was changed.\n' >&2
      return 1
    fi
    printf '   Wavesmith gets its programs from Homebrew, which is not on this Mac yet.\n'
    printf '   To install it, macOS needs your password: the one you log in to this Mac with. Homebrew makes a folder outside your home folder.\n'
    printf '   macOS asks for it here. Wavesmith does not see it or keep it. Nothing appears while you type. Press Return at the end.\n'
    if ! sudo -v </dev/tty; then
      printf '❌ macOS did not accept a password, so Homebrew was not installed. Nothing was changed.\n' >&2
      printf '   Run the Wavesmith installer again to try once more. Or paste this line, which is Homebrew'"'"'s own installer, and then run the Wavesmith installer again:\n\n     %s\n\n' "$own_line" >&2
      return 1
    fi
    asked=1
  fi
  script="$(curl -fsSL --proto '=https' --tlsv1.2 "$url")" && [[ -n "$script" ]] || {
    if [[ "$asked" -eq 1 ]]; then sudo -k; fi
    printf '❌ Could not download Homebrew'"'"'s installer. Check the internet connection, then run the Wavesmith installer again.\n' >&2
    return 1
  }
  # macOS forgets the password after a few minutes, and Apple's developer tools can take longer.
  (while sleep 50; do sudo -n -v || exit 0; done) </dev/null >/dev/null 2>&1 &
  keep=$!
  NONINTERACTIVE=1 /bin/bash -c "$script" </dev/null || status=$?
  kill "$keep" 2>/dev/null || true
  wait "$keep" 2>/dev/null || true
  if [[ "$asked" -eq 1 ]]; then sudo -k || true; fi
  if [[ "$status" -ne 0 ]]; then
    printf '❌ Homebrew could not be installed. The lines above say why. When that is solved, run the Wavesmith installer again.\n' >&2
    return 1
  fi
  find_brew || { printf '❌ Homebrew is still missing.\n' >&2; return 1; }
}
# WAVESMITH_BREW_END

# WAVESMITH_LINUX_ENGINE_BEGIN
# Linux, before anything is installed for the music engine. Returns 1 when the person says no.
# Without a terminal there is nobody to ask, and the notice stands above what follows.
agree_to_linux_engine() {
  local answer=""
  printf '\n==> The music engine on Linux\n'
  printf '   Nobody has run the music engine on Linux yet. Only the app itself was tried there, in demo mode. So making songs may not work after this.\n'
  printf '   What follows downloads the engine, its Python packages and about 15 GB of models, in two parts: 10 GB to make songs, then 5 GB to make them longer.\n'
  printf '   The other choice is a hosted engine: a company makes the songs, with your own key, and nothing of this is downloaded.\n'
  printf '   For that, run the installer with --demo, then follow "With a hosted music engine" in docs/LINUX_CUDA.md.\n'
  if ! has_terminal; then return 0; fi
  printf '\n   Download the music engine now? [y/N] '
  IFS= read -r answer </dev/tty || printf '\n'
  case "$answer" in
    y | Y | yes | Yes | YES) return 0 ;;
  esac
  printf '   Nothing was downloaded, and nothing was changed.\n'
  if is_wavesmith_copy "$DEST"; then printf '   To update this copy without the engine: wavesmith update\n'; fi
  return 1
}
# WAVESMITH_LINUX_ENGINE_END

# WAVESMITH_NODE_BEGIN
# What pnpm needs. The wavesmith command itself needs 22.6.
WAVESMITH_NODE_MIN="22.13"

# True when version $1 is $2 or newer. v22.9.0 is older than 22.13.
wavesmith_at_least() {
  local have="${1#v}." want="${2#v}." a b _
  for _ in 1 2 3; do
    a="${have%%.*}" b="${want%%.*}"
    have="${have#*.}" want="${want#*.}"
    a="${a:-0}" b="${b:-0}"
    [[ "$a" =~ ^[0-9]+$ && "$b" =~ ^[0-9]+$ ]] || return 1
    if [[ "$a" -gt "$b" ]]; then return 0; fi
    if [[ "$a" -lt "$b" ]]; then return 1; fi
  done
}

# The places the wavesmith command looks in, the first one last. Later shells may not have them on PATH.
wavesmith_path() {
  local dir
  for dir in "${HOME}/.local/bin" /opt/homebrew/bin /usr/local/bin \
    /opt/homebrew/opt/python@3.12/bin /usr/local/opt/python@3.12/bin; do
    if [[ -d "$dir" ]]; then PATH="$dir:$PATH"; fi
  done
  # Prefer the Node 22 keg without replacing another Node on the Mac.
  if [[ -x /opt/homebrew/opt/node@22/bin/node ]]; then
    PATH="/opt/homebrew/opt/node@22/bin:$PATH"
  elif [[ -x /usr/local/opt/node@22/bin/node ]]; then
    PATH="/usr/local/opt/node@22/bin:$PATH"
  fi
  # Linux: the installer keeps Node, pnpm and uv here.
  if [[ -d "${HOME}/.local/share/wavesmith/bin" ]]; then PATH="${HOME}/.local/share/wavesmith/bin:$PATH"; fi
  export PATH
}

# Makes node the first one on PATH that is new enough, else (on a Mac) one in Homebrew's folders.
# PATH stays as it is when the first Node will do. When none will, returns 1, with what there is
# in WAVESMITH_NODE_OLD.
wavesmith_use_node() {
  local rest="${PATH}:" dir version
  if [[ "$(uname -s)" == "Darwin" ]]; then
    rest+="/opt/homebrew/opt/node@22/bin:/usr/local/opt/node@22/bin:/opt/homebrew/bin:/usr/local/bin:"
  fi
  WAVESMITH_NODE_OLD=""
  while [[ -n "$rest" ]]; do
    dir="${rest%%:*}"
    rest="${rest#*:}"
    [[ -n "$dir" && -f "$dir/node" && -x "$dir/node" ]] || continue
    version="$("$dir/node" --version 2>/dev/null)" || version=""
    if wavesmith_at_least "$version" "$WAVESMITH_NODE_MIN"; then
      if [[ -n "$WAVESMITH_NODE_OLD" ]] || ! command -v node >/dev/null 2>&1; then export PATH="$dir:$PATH"; fi
      hash -r
      return 0
    fi
    WAVESMITH_NODE_OLD="${WAVESMITH_NODE_OLD:-$dir/node (${version:-it does not run})}"
  done
  return 1
}
# WAVESMITH_NODE_END

# 1 when this run ended before it changed anything of the copy, because that one was in use.
LEFT_ALONE=0
cleanup() {
  local status=$?
  [[ -z "${tmp:-}" ]] || rm -rf "$tmp"
  if [[ -n "${progress:-}" && -n "${DEST:-}" && -x "$DEST/scripts/mark-setup-stopped.sh" ]]; then
    "$DEST/scripts/mark-setup-stopped.sh" "$progress" || true
  fi
  # A failed setup leaves the page up so the browser can show the next step.
  # Success closes that temporary page. The progress file stays either way.
  if [[ "$status" -eq 0 && -n "${DEST:-}" && -x "$DEST/scripts/setup-ui.sh" ]]; then
    "$DEST/scripts/setup-ui.sh" stop >/dev/null 2>&1 || true
  elif [[ "$status" -ne 0 && -n "${progress:-}" ]]; then
    printf '   Setup did not finish. If a browser window is open, it says what to do next. Your songs stay put.\n' >&2
  elif [[ "$status" -ne 0 ]]; then
    # Before anything began there is no setup to finish, and the line above says it all.
    if [[ "$LEFT_ALONE" -eq 0 ]]; then printf '   Setup did not finish. Your songs stay put.\n' >&2; fi
  fi
  if [[ "$status" -ne 0 && "$WAS_RUNNING" -eq 1 ]]; then
    printf '   Wavesmith was stopped for this and is not running now. When the problem is solved, run the installer again, then type: %s\n' "$START_LINE" >&2
  fi
}

main() {
  step() { printf '\n==> %s\n' "$1"; }
  note() { printf '   %s\n' "$1"; }
  fail() { printf '❌ %s\n' "$1" >&2; exit 1; }

  trap cleanup EXIT
  # Where a later shell of this person looks for the wavesmith command's Node.
  local person_path="$PATH"
  # No usage reports to the makers of Next.js. See next.config.ts.
  export NEXT_TELEMETRY_DISABLED=1

  local demo=0 arg
  for arg in "$@"; do
    case "$arg" in
      --demo) demo=1 ;;
      *) fail "Unknown option: ${arg}. The only one is --demo, which installs the app without the music engine." ;;
    esac
  done

  local os computer
  os="$(uname -s)"
  case "$os" in
    Darwin) computer="This Mac" ;;
    Linux) computer="This computer" ;;
    *) fail "Wavesmith runs on a Mac and on Linux. This is ${os}." ;;
  esac

  choose_dest "${BASH_SOURCE[0]:-}" || exit 1
  if keeps_demo "$DEST/.env"; then demo=1; fi

  if [[ "$os" == "Darwin" ]]; then
    step "Checking Homebrew"
    if ! find_brew; then
      step "Installing Homebrew from the official installer"
      install_brew || exit 1
    fi
    note "Homebrew $(brew --version | head -1)"

    ensure_pkg() {
      local cmd="$1"
      local pkg="$2"
      if command -v "$cmd" >/dev/null 2>&1; then
        note "$cmd is already installed"
      else
        step "Installing $pkg"
        brew install "$pkg"
      fi
    }

    prepend_node22() {
      local prefix=""
      if command -v brew >/dev/null 2>&1; then
        prefix="$(brew --prefix node@22 2>/dev/null || true)"
      fi
      if [[ -z "$prefix" || ! -d "$prefix/bin" ]]; then
        if [[ -d /opt/homebrew/opt/node@22/bin ]]; then
          prefix="/opt/homebrew/opt/node@22"
        elif [[ -d /usr/local/opt/node@22/bin ]]; then
          prefix="/usr/local/opt/node@22"
        fi
      fi
      if [[ -n "$prefix" && -d "$prefix/bin" ]]; then
        export PATH="${prefix}/bin:${PATH}"
      fi
    }

    # The same Node as the wavesmith command will find, which is not always the first one in this shell.
    use_command_node() {
      local found
      found="$(PATH="$person_path" && wavesmith_path && wavesmith_use_node && command -v node)" || return 1
      export PATH="$(dirname "$found"):${PATH}"
      hash -r
    }

    step "Checking Node.js ${WAVESMITH_NODE_MIN} or newer"
    if ! use_command_node; then
      if command -v node >/dev/null 2>&1; then
        step "Installing Node.js 22 (this Mac has Node $(node --version)). Your other Node stays in place."
      else
        step "Installing Node.js 22"
      fi
      brew install node@22
      prepend_node22
      if ! use_command_node; then
        # Homebrew in a folder of its own: only a link makes this Node visible to the command.
        brew link node@22 && use_command_node ||
          fail "Node.js 22 is installed, but the wavesmith command would not find it. Open a new Terminal window and run the installer again."
      fi
    fi
    note "Using Node $(node --version)"

    ensure_pkg pnpm pnpm
    ensure_pkg uv uv
    ensure_pkg ffmpeg ffmpeg
    ensure_pkg git git

    if ! command -v python3.12 >/dev/null 2>&1; then
      step "Installing Python 3.12"
      brew install python@3.12
    fi
    local pyprefix
    pyprefix="$(brew --prefix python@3.12 2>/dev/null || true)"
    if [[ -n "$pyprefix" && -d "$pyprefix/bin" ]]; then
      export PATH="${pyprefix}/bin:${PATH}"
    fi
    if command -v python3.12 >/dev/null 2>&1; then
      note "$(python3.12 --version)"
    else
      note "python3.12 is not on PATH yet. uv can still fetch Python 3.12 during setup."
    fi
  else
    if [[ "$EUID" -eq 0 ]] && [[ ! -O "$HOME" || ( -e "$DEST" && ! -O "$DEST" ) ]]; then
      fail "Run the installer without sudo. Otherwise you could not change the files it puts in your folders."
    fi
    local own_folder
    if own_folder="$(in_own_folder)"; then fail "$own_folder"; fi
    if [[ "$demo" -eq 0 ]]; then
      local models
      models="$(configured_dir ENGINE_DIR engine/ACE-Step-1.5)/checkpoints"
      if [[ ! -f "$models/acestep-v15-turbo/model.safetensors" || ! -f "$models/acestep-v15-base/model.safetensors" ]]; then
        agree_to_linux_engine || exit 1
      fi
    fi
    local node_arch uv_arch uv_sha
    case "$(uname -m)" in
      x86_64 | amd64) node_arch="x64" uv_arch="x86_64" uv_sha="$UV_SHA256_X86_64" ;;
      aarch64 | arm64) node_arch="arm64" uv_arch="aarch64" uv_sha="$UV_SHA256_AARCH64" ;;
      *) fail "Wavesmith needs a 64-bit Intel, AMD or ARM processor. This one is $(uname -m)." ;;
    esac

    step "Checking the programs Wavesmith needs from the system"
    local missing=()
    command -v curl >/dev/null 2>&1 || missing+=(curl ca-certificates)
    command -v git >/dev/null 2>&1 || missing+=(git)
    command -v tar >/dev/null 2>&1 || missing+=(tar)
    command -v gzip >/dev/null 2>&1 || missing+=(gzip)
    # Demo mode plays one ready-made clip and converts nothing.
    if [[ "$demo" -eq 0 ]] && ! { command -v ffmpeg && command -v ffprobe; } >/dev/null 2>&1; then missing+=(ffmpeg); fi
    if [[ "${#missing[@]}" -eq 0 ]]; then
      note "All of them are installed"
    elif ! command -v apt-get >/dev/null 2>&1; then
      fail "These programs are missing: ${missing[*]}. Install them with your system's package manager, then run the installer again. It can only do that itself on Debian and Ubuntu."
    else
      local admin=()
      if [[ "$EUID" -ne 0 ]]; then
        # -n: never stop at a password question. The person gets the line to type instead.
        if command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
          admin=(sudo -n)
        else
          printf '   These programs are missing: %s\n' "${missing[*]}" >&2
          printf '   Installing them needs an administrator. Type this line, then run the installer again:\n\n' >&2
          printf '     sudo apt-get update && sudo apt-get install -y %s\n\n' "${missing[*]}" >&2
          fail "Nothing was installed."
        fi
      fi
      step "Installing ${missing[*]}"
      "${admin[@]}" apt-get -o DPkg::Lock::Timeout=120 update </dev/null &&
        "${admin[@]}" env DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=120 install -y "${missing[@]}" </dev/null ||
        fail "Those programs could not be installed. The lines above say why. Run the installer again when that is solved."
    fi

    # Every script of Wavesmith looks in this folder first, so nothing depends on the person's shell.
    local tools="${HOME}/.local/share/wavesmith"
    export PATH="${tools}/bin:${HOME}/.local/bin:${PATH}"
    mkdir -p "$tools/bin" && tmp="$(mktemp -d "$tools/download.XXXXXX")" ||
      fail "Could not write to ${tools}."

    # $1 address, $2 file
    download() {
      curl -fsSL --proto '=https' --tlsv1.2 --connect-timeout 15 --retry 3 -o "$2" "$1" ||
        fail "Could not download $1. Check the internet connection and the free disk space, then run the installer again."
    }
    # $1 file, $2 the sum it must have, $3 sha256sum or sha512sum
    must_match() {
      [[ -n "$2" && "$("$3" <"$1")" == "$2  -" ]] ||
        fail "A download was damaged or changed on the way ($(basename "$1")), so it was not used. Run the installer again."
    }
    # $1 archive, $2 folder. Unpacked beside its place, then moved there, so a stopped run leaves no half of it.
    unpack() {
      mkdir "$tmp/unpacked" && tar -xzf "$1" -C "$tmp/unpacked" --strip-components 1 --no-same-owner &&
        rm -rf "$2" && mv "$tmp/unpacked" "$2" ||
        fail "Could not unpack $(basename "$1"). Check the free disk space, then run the installer again."
    }
    # Puts the newest Node 22 in $tmp/node, checked and tried. Nothing is there afterwards when $1, the
    # version in use, is that one already.
    fetch_node() {
      local url="https://nodejs.org/dist/latest-v22.x" file version
      download "$url/SHASUMS256.txt" "$tmp/SHASUMS256.txt"
      file="$(grep -oE "node-v22\.[0-9]+\.[0-9]+-linux-${node_arch}\.tar\.gz\$" "$tmp/SHASUMS256.txt" | head -1 || true)"
      [[ -n "$file" ]] || fail "nodejs.org has no Node.js 22 for this processor."
      version="${file#node-}"
      version="${version%%-*}"
      if [[ -n "${1:-}" ]] && wavesmith_at_least "$1" "$version"; then return 0; fi
      download "$url/$file" "$tmp/$file"
      must_match "$tmp/$file" "$(awk -v f="$file" '$2 == f { print $1 }' "$tmp/SHASUMS256.txt")" sha256sum
      unpack "$tmp/$file" "$tmp/node"
      [[ "$("$tmp/node/bin/node" --version 2>/dev/null || true)" == "$version" ]] ||
        fail "Node.js was downloaded, but it does not run here. It needs a system with glibc 2.28 or newer. Alpine and other musl systems are not supported."
    }
    # A folder for each version, so the one in use is whole until the link moves to the next.
    place_node() {
      local home_of_node
      home_of_node="$tools/node-$("$tmp/node/bin/node" --version)"
      rm -rf "$home_of_node" && mv "$tmp/node" "$home_of_node" && link_node "$home_of_node"
    }
    link_node() {
      rm -f "$tmp/link" && ln -s "$1/bin/node" "$tmp/link" && mv -f "$tmp/link" "$tools/bin/node" && hash -r
    }

    step "Checking Node.js ${WAVESMITH_NODE_MIN} or newer"
    if ! wavesmith_use_node; then
      step "Downloading Node.js 22 for Wavesmith. Any other Node stays in place."
      fetch_node
      place_node || fail "Could not put Node.js in ${tools}. Check the free disk space, then run the installer again."
    elif [[ "$(command -v node)" != "$tools/bin/node" ]]; then
      # A Node from nvm and the like is only found in some shells. Remember this one.
      ln -sfn "$(node -p process.execPath)" "$tools/bin/node"
    fi
    export PATH="${tools}/bin:${PATH}"
    hash -r
    note "Using Node $(node --version)"

    if [[ ! -f "$tools/pnpm-$PNPM_VERSION/bin/pnpm.mjs" ]]; then
      step "Downloading pnpm ${PNPM_VERSION} for Wavesmith"
      download "https://registry.npmjs.org/pnpm/-/pnpm-$PNPM_VERSION.tgz" "$tmp/pnpm.tgz"
      must_match "$tmp/pnpm.tgz" "$PNPM_SHA512" sha512sum
      unpack "$tmp/pnpm.tgz" "$tools/pnpm-$PNPM_VERSION"
    fi
    chmod +x "$tools/pnpm-$PNPM_VERSION/bin/pnpm.mjs"
    ln -sfn "$tools/pnpm-$PNPM_VERSION/bin/pnpm.mjs" "$tools/bin/pnpm"
    hash -r
    note "Using pnpm $(pnpm --version)"

    if [[ "$demo" -eq 0 ]]; then
      if ! command -v uv >/dev/null 2>&1; then
        step "Downloading uv ${UV_VERSION} for Wavesmith"
        download "https://github.com/astral-sh/uv/releases/download/$UV_VERSION/uv-$uv_arch-unknown-linux-gnu.tar.gz" "$tmp/uv.tar.gz"
        must_match "$tmp/uv.tar.gz" "$uv_sha" sha256sum
        unpack "$tmp/uv.tar.gz" "$tools/uv"
        ln -sfn "$tools/uv/uv" "$tools/bin/uv"
      elif [[ "$(command -v uv)" != "$tools/bin/uv" ]]; then
        ln -sfn "$(command -v uv)" "$tools/bin/uv"
      fi
      note "$(uv --version)"
    fi
  fi
  local repo="${WAVESMITH_REPO:-https://github.com/siriusbontea/wave-smith.git}"

  # Not earlier: what is missing can take many minutes to install, or end this run, and a song may be playing.
  # The page of a setup that failed can still be open on port 3000, running the files that change next.
  if [[ -x "$DEST/scripts/setup-ui.sh" ]]; then "$DEST/scripts/setup-ui.sh" stop || true; fi
  stop_running || { LEFT_ALONE=1; exit 1; }
  if [[ "$WAS_RUNNING" -eq 0 ]]; then
    # The port that is named at the end: of the copy that a failed run had stopped, else the one of this shell.
    local left_port
    left_port="$(cat "$(port_file)" 2>/dev/null || true)"
    if [[ ! "$left_port" =~ ^[0-9]+$ ]]; then left_port="${PORT:-}"; fi
    use_port "$left_port"
  fi
  local previous_node=""
  if [[ "$os" == "Linux" ]]; then
    # Wavesmith's own Node gets the updates of Node 22 here. A Node of the person's is their own business.
    local linked now_node problem
    linked="$(readlink "$tools/bin/node" || true)"
    if [[ "$linked" == "$tools/node"* && ! -e "$tmp/SHASUMS256.txt" ]]; then
      now_node="$(node --version)"
      if ! problem="$(fetch_node "$now_node" 2>&1)"; then
        note "Node stays at ${now_node}. Looking for a newer one did not work: ${problem##*❌ }"
      elif [[ -e "$tmp/node" ]]; then
        if place_node; then
          previous_node="${linked%/bin/node}"
          note "Updated Wavesmith's own Node from ${now_node} to $(node --version)"
        else
          note "Node stays at ${now_node}. The newer one could not be put in ${tools}."
        fi
      fi
    fi
  fi

  if [[ -d "$DEST/.git" ]]; then
    step "Updating ${DEST}"
    if [[ -n "$(git -C "$DEST" status --porcelain)" ]]; then
      note "This checkout has local changes. Leaving those files as they are."
    else
      git -C "$DEST" pull --ff-only || note "Could not fast-forward. Continuing with this checkout."
    fi
  elif is_wavesmith_copy "$DEST"; then
    step "Using the copy in ${DEST}"
    note "It has no .git folder, so it is not updated. Its files are used as they are."
  elif [[ -e "$DEST" ]]; then
    fail "${DEST} exists and is not a Wavesmith checkout. Move it aside and run the installer again."
  else
    step "Cloning Wavesmith into ${DEST}"
    git clone "$repo" "$DEST"
  fi
  # An old command does not see its own running copy on a Mac. The one that is there now does.
  if [[ "$WAS_RUNNING" -eq 0 ]]; then stop_running || exit 1; fi
  if [[ "$os" == "Linux" ]] && ! is_wavesmith_copy "$DEST"; then
    fail "The copy in ${DEST} is not complete. Move it aside and run the installer again."
  fi
  # Again, now that there surely is a Node to read .env with.
  if [[ "$os" == "Linux" ]] && own_folder="$(in_own_folder)"; then fail "$own_folder"; fi

  # Both folders can be on another disk. .env is not there yet in a new copy, and then they are inside it.
  local engine_dir data_dir need_gb=25
  engine_dir="$(configured_dir ENGINE_DIR engine/ACE-Step-1.5)" && data_dir="$(configured_dir DATA_DIR data)" || exit 1
  if [[ -f "$engine_dir/checkpoints/acestep-v15-turbo/model.safetensors" ]]; then
    need_gb=5
  fi
  # $1 folder, which may not exist yet, $2 GB
  need_space() {
    local place="$1" free_kb
    while [[ ! -d "$place" ]]; do place="$(dirname "$place")"; done
    free_kb="$(df -Pk "$place" | free_kb_from_df)"
    if [[ ! "$free_kb" =~ ^[0-9]+$ ]]; then
      fail "Could not check free disk space in ${place}. Free about $2 GB, then run the installer again."
    fi
    if [[ "$free_kb" -lt $(($2 * 1024 * 1024)) ]]; then
      fail "${computer} has about $((free_kb / 1024 / 1024)) GB free in ${place}. Wavesmith needs about $2 GB. Free some space, then run the installer again."
    fi
    note "About $((free_kb / 1024 / 1024)) GB free"
  }
  if [[ "$demo" -eq 1 ]]; then
    need_space "$DEST" 3
  else
    if [[ "$engine_dir/" != "$DEST/"* ]]; then need_space "$DEST" 3; fi
    need_space "$engine_dir" "$need_gb"
  fi

  step "Putting the wavesmith command on your PATH"
  mkdir -p "${HOME}/.local/bin"
  ln -sfn "$DEST/scripts/wavesmith" "${HOME}/.local/bin/wavesmith"
  chmod +x \
    "$DEST/scripts/wavesmith" \
    "$DEST/scripts/install.sh" \
    "$DEST/scripts/setup.sh" \
    "$DEST/scripts/setup-ui.sh" \
    "$DEST/scripts/mark-setup-stopped.sh" \
    "$DEST/scripts/wavesmith-login.sh" \
    "$DEST/scripts/build-mac-app.sh"
  local marker="# Wavesmith"
  # The profile must keep this literal so it expands in the user's later shells.
  # shellcheck disable=SC2016
  local snippet='export PATH="$HOME/.local/bin:$PATH"'
  local profile
  local profiles=("${HOME}/.zprofile" "${HOME}/.bash_profile")
  if [[ "$os" == "Linux" ]]; then
    # Bash reads ~/.profile only while there is no ~/.bash_profile, so none is created here.
    profiles=("${HOME}/.profile" "${HOME}/.bashrc")
    if [[ -f "${HOME}/.bash_profile" ]]; then profiles+=("${HOME}/.bash_profile"); fi
    if [[ -f "${HOME}/.bash_login" ]]; then profiles+=("${HOME}/.bash_login"); fi
    if [[ -f "${HOME}/.zshrc" || "${SHELL:-}" == */zsh ]]; then profiles+=("${HOME}/.zshrc"); fi
    if [[ "${SHELL:-}" == */fish ]]; then note "For the fish shell, type once: fish_add_path ~/.local/bin"; fi
  fi
  for profile in "${profiles[@]}"; do
    if [[ -f "$profile" ]] && grep -q "$marker" "$profile"; then
      note "PATH already mentions Wavesmith in ${profile}"
    else
      printf '\n%s\n%s\n' "$marker" "$snippet" >>"$profile"
      note "Added ~/.local/bin to ${profile}"
    fi
  done
  export PATH="${HOME}/.local/bin:${PATH}"

  # The menu bar app reads this file.
  if [[ "$os" == "Darwin" ]]; then
    local state="${HOME}/Library/Application Support/Wavesmith"
    mkdir -p "$state"
    printf '%s\n' "$DEST" >"$state/root"
  fi

  step "Installing the app dependencies"
  # Until the build at the end, the one that is there is not taken for up to date.
  "$DEST/scripts/wavesmith" __packages-change >/dev/null 2>&1 || true
  if [[ ! -f "$DEST/.env" ]]; then
    cp "$DEST/.env.example" "$DEST/.env"
    note "Created .env from .env.example"
  else
    note ".env is already there and was left unchanged"
  fi
  if [[ "$demo" -eq 1 ]] && ! keeps_demo "$DEST/.env"; then
    set_demo "$DEST/.env"
    note "Demo mode is on (MOCK_ENGINE=1 in .env)"
  fi
  note "This downloads the parts of the app. That can take many minutes (15 on a slow external disk in our test), and at times nothing new is shown."
  if [[ "$os" == "Darwin" ]]; then
    (cd "$DEST" && pnpm install)
  else
    (cd "$DEST" && pnpm install --config.confirm-modules-purge=false --config.update-notifier=false </dev/null) ||
      fail "The app's packages could not be installed. The lines above say why. Run the installer again when that is solved."
  fi
  # The song library's program is built for one Node version, and this run may have found another.
  local library_test='new (require("better-sqlite3"))(":memory:")'
  if ! (cd "$DEST" && node -e "$library_test" >/dev/null 2>&1); then
    if ! (cd "$DEST" && pnpm rebuild better-sqlite3 </dev/null && node -e "$library_test"); then
      if [[ -n "$previous_node" ]]; then link_node "$previous_node" || true; fi
      fail "The program that keeps the song library does not work with Node $(node --version)."
    fi
  fi
  if [[ "$os" == "Linux" ]]; then
    local old_node
    linked="$(readlink "$tools/bin/node" || true)"
    for old_node in "$tools/node" "$tools"/node-v*; do
      if [[ -d "$old_node" && "$linked" != "$old_node/bin/node" ]]; then rm -rf "$old_node"; fi
    done
  fi

  if [[ "$demo" -eq 1 ]]; then
    step "Preparing the library"
    WAVESMITH_INSTALLER=1 "$DEST/scripts/setup.sh" --no-engine
  else
    step "Opening the setup screen"
    local port="${PORT:-3000}"
    mkdir -p "$data_dir"
    progress="$data_dir/setup-progress.json"
    node -e '
  const fs = require("node:fs");
  const body = {
    running: true,
    phase: "setup",
    percent: null,
    etaSeconds: null,
    message: "Installing the music engine. The first download is about 15 GB of models, in two parts.",
    updatedAt: new Date().toISOString(),
    // Without it, a setup that was killed would look like one that is under way.
    process: JSON.parse(process.argv[2] || "null"),
  };
  fs.writeFileSync(process.argv[1], JSON.stringify(body));
  ' "$progress" "$(node --disable-warning=ExperimentalWarning --experimental-strip-types "$DEST/cli/process-note.ts" "$$" 2>/dev/null || true)"

    if "$DEST/scripts/setup-ui.sh" start; then
      local ready=0
      local _
      for _ in $(seq 1 90); do
        if curl -fsS "http://127.0.0.1:${port}/api/health" >/dev/null 2>&1; then
          ready=1
          break
        fi
        sleep 1
      done
      if [[ "$ready" -eq 1 ]]; then
        note "Progress is on screen at http://127.0.0.1:${port}"
        if [[ "$os" == "Darwin" ]]; then
          open "http://127.0.0.1:${port}" || true
        elif [[ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]] && command -v xdg-open >/dev/null 2>&1; then
          (xdg-open "http://127.0.0.1:${port}" >/dev/null 2>&1 &)
        fi
      else
        note "The page is not up yet. This terminal still shows each step."
      fi
    else
      note "The setup screen did not start. Setup will continue in this terminal."
    fi

    step "Downloading models and finishing setup (safe to re-run)"
    WAVESMITH_INSTALLER=1 "$DEST/scripts/setup.sh"

    step "Closing the setup screen"
    "$DEST/scripts/setup-ui.sh" stop || true
  fi

  if [[ "$os" == "Darwin" ]]; then
    step "Building the menu bar app"
    # As in wavesmith update: one that is open is closed and opened again.
    if "$DEST/scripts/wavesmith" __menu-bar; then
      note "Wavesmith.app is in ~/Applications"
    else
      note "The menu bar app was not built. The wavesmith command still works."
    fi
  else
    step "Skipping the menu bar app and Launch at Login"
    note "Both are only for a Mac. The wavesmith command does the same work here."
  fi

  step "Building the production app"
  (cd "$DEST" && pnpm build)
  # What an update that was cut short had set aside. This build takes its place.
  rm -rf "$DEST/.next-before-update"
  # Which files it was made from, for wavesmith update and wavesmith start.
  "$DEST/scripts/wavesmith" __built >/dev/null 2>&1 || true

  # Said only when the command really runs, with what a later shell has.
  local command_problem
  command_problem="$(PATH="$person_path" "$DEST/scripts/wavesmith" help 2>&1 >/dev/null)" ||
    fail "The app is built, but the wavesmith command does not run: ${command_problem}"

  if [[ "$WAS_RUNNING" -eq 1 ]]; then
    step "Starting Wavesmith again"
    WAS_RUNNING=0
    (if [[ -n "$START_PORT" ]]; then export PORT="$START_PORT"; fi
      PATH="$person_path" "$DEST/scripts/wavesmith" start) ||
      fail "Wavesmith is installed, but it did not start. The lines above say why. After that, type: ${START_LINE}"
    printf '\nWavesmith is installed, and it is running again.\n'
  else
    printf '\nWavesmith is installed.\n'
    printf 'Open a new Terminal window, and type there:\n\n'
    printf '  %s\n\n' "$START_LINE"
    printf 'That opens http://127.0.0.1:%s when the app is ready.\n' "${START_PORT:-3000}"
  fi
  rm -f "$(port_file)"
  if [[ "$demo" -eq 1 ]]; then
    printf 'This is demo mode: every song is the same short sample. The Guide says how to leave it.\n'
  fi
  if [[ "$os" == "Darwin" ]]; then
    printf 'The menu bar app is unsigned. The first time, right-click Wavesmith in Applications, choose Open, then Open.\n'
  fi
}

main "$@"
