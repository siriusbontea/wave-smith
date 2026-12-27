# scripts/use-node.sh — sourced, not run. Which Node Wavesmith uses.
# scripts/install.sh has the same block, because it also runs before there is a copy to source
# this from. A test keeps the two, and the check in cli/doctor.ts, the same.

# No usage reports to the makers of Next.js, from anything the scripts start. See next.config.ts.
export NEXT_TELEMETRY_DISABLED=1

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

# The same, or says what to do. $1 is Wavesmith's folder.
wavesmith_need_node() {
  if wavesmith_use_node; then return 0; fi
  printf 'Wavesmith needs Node.js %s or newer.\n' "$WAVESMITH_NODE_MIN" >&2
  if [[ -n "$WAVESMITH_NODE_OLD" ]]; then printf 'Found only an older one: %s\n' "$WAVESMITH_NODE_OLD" >&2; fi
  if [[ "$(uname -s)" == "Darwin" ]]; then
    printf 'Fix: brew install node@22\nYour other Node stays in place.\n' >&2
  else
    printf 'Fix: run the installer again: cd %q && ./scripts/install.sh\n' "$1" >&2
  fi
  return 1
}

# The settings files as the app reads them, exported. A plain "source .env" reads some lines differently.
# $1 is Wavesmith's folder, $2 is development or production. Needs wavesmith_need_node first.
wavesmith_env() {
  local lines
  lines="$(node --disable-warning=ExperimentalWarning --experimental-strip-types "$1/cli/env-shell.ts" "$2" "$1")" || return 1
  eval "$lines"
}
