#!/usr/bin/env bash
# install.sh — install Wavesmith on macOS or Linux with one command:
#
#   curl -fsSL https://raw.githubusercontent.com/siriusbontea/wave-smith/main/install.sh | bash
#
# What it does, in order — nothing outside your home folder, no sudo:
#   1. checks this computer (system, free disk space)
#   2. gets the tools Wavesmith needs that you do not already have:
#        Node 22 and pnpm  → kept inside the Wavesmith folder (.runtime/)
#        uv                → its official installer, into ~/.local/bin
#   3. downloads Wavesmith into ~/Wavesmith (or updates it if it is there)
#   4. runs scripts/setup.sh: the music engine, its models (~10 GB), stem
#      separation and MIDI export, the app itself
#   5. adds the `wavesmith` command to ~/.local/bin
#   6. on a Mac, builds Wavesmith.app into ~/Applications
#
# Options (after `bash -s --` when piping, e.g. `... | bash -s -- --no-engine`):
#   --dir <folder>      install somewhere other than ~/Wavesmith
#   --no-engine         skip the music engine and its models (demo mode, or a
#                       hosted music service; add the engine later with
#                       `wavesmith setup`)
#   --no-audio-tools    skip stem separation and MIDI export
#   --demo              implies --no-engine --no-audio-tools and switches demo
#                       mode on: tour the app with a built-in sample song
#   --source <folder>   install from a local copy of the code instead of
#                       downloading it (for testing and offline installs)
#
# Safe to run again: every step checks before it acts.
#
# Verified on macOS / Apple Silicon. On Linux the app and this script are
# verified in a container; the music engine on NVIDIA hardware is NOT verified
# (docs/LINUX_CUDA.md).
set -euo pipefail

# Everything runs from main(), called on the last line: if the download of
# this script is cut off half-way, nothing runs at all.
main() {
REPO_URL="${WAVESMITH_REPO:-https://github.com/siriusbontea/wave-smith.git}"
REPO_REF="${WAVESMITH_REF:-main}"
DEST="${WAVESMITH_HOME:-$HOME/Wavesmith}"
SOURCE=""
SETUP_ARGS=()
DEMO=0
NODE_LINE="v22" # the Node release line fetched when none is installed

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dir) DEST="$2"; shift 2 ;;
    --source) SOURCE="$2"; shift 2 ;;
    --no-engine) SETUP_ARGS+=("--no-engine"); shift ;;
    --no-audio-tools) SETUP_ARGS+=("--no-audio-tools"); shift ;;
    --demo) DEMO=1; SETUP_ARGS+=("--no-engine" "--no-audio-tools"); shift ;;
    -h | --help)
      if [[ -f "$0" ]]; then sed -n '2,32p' "$0" | sed 's/^# \{0,1\}//'
      else echo "Options: --demo  --no-engine  --no-audio-tools  --dir <folder>  --source <folder>"; fi
      exit 0 ;;
    *) echo "Unknown option: $1 (try --help)" >&2; exit 2 ;;
  esac
done

say()  { printf '\n\033[1m%s\033[0m\n' "$1"; }
ok()   { printf '  ✅ %s\n' "$1"; }
warn() { printf '  ⚠️  %s\n' "$1"; }
die()  { printf '\n  ❌ %s\n' "$1" >&2; exit 1; }

# ── 1. This computer ─────────────────────────────────────────────────────────
say "Checking this computer"
OS="$(uname -s)"; ARCH="$(uname -m)"
case "$OS" in
  Darwin) NODE_OS="darwin" ;;
  Linux) NODE_OS="linux" ;;
  *) die "Wavesmith runs on macOS and Linux. This looks like $OS." ;;
esac
case "$ARCH" in
  arm64 | aarch64) NODE_ARCH="arm64" ;;
  x86_64 | amd64) NODE_ARCH="x64" ;;
  *) die "Unsupported processor type: $ARCH" ;;
esac
ok "$OS on $ARCH"

command -v curl >/dev/null || die "curl is needed. Install it with your system's package manager and run this again."
if ! command -v git >/dev/null; then
  if [[ "$OS" == "Darwin" ]]; then
    die "git is needed. Run:  xcode-select --install   (a small Apple download), then run this again."
  fi
  die "git is needed. Install it (Debian/Ubuntu: sudo apt install git) and run this again."
fi

# Free space where Wavesmith will live. The engine and its models take about
# 11 GB, the audio tools about 2 GB, the app about 1 GB (measured on macOS).
WANT_GB=20
[[ " ${SETUP_ARGS[*]-} " == *" --no-engine "* ]] && WANT_GB=4
PARENT="$(dirname "$DEST")"; mkdir -p "$PARENT"
FREE_GB="$(df -Pk "$PARENT" | awk 'NR==2 {printf "%d", $4/1024/1024}')"
if [[ "$FREE_GB" -lt "$WANT_GB" ]]; then
  die "Only $FREE_GB GB free in $PARENT — Wavesmith needs about $WANT_GB GB. Free some space, or choose another place with --dir."
fi
ok "$FREE_GB GB free"

# ── 2. Get Wavesmith ─────────────────────────────────────────────────────────
say "Getting Wavesmith"
if [[ -n "$SOURCE" ]]; then
  [[ -f "$SOURCE/package.json" ]] || die "--source $SOURCE does not look like a copy of Wavesmith."
  mkdir -p "$DEST"
  # Code only: never another machine's songs, engine, build or tools. Copied
  # entry by entry because tar's --exclude means different things on macOS
  # and Linux (on macOS "./engine" also drops lib/engine).
  for entry in "$SOURCE"/* "$SOURCE"/.[!.]*; do
    [[ -e "$entry" ]] || continue
    case "$(basename "$entry")" in
      node_modules | .next | data | engine | .runtime | .env | test-results | playwright-report | build | .git | .DS_Store) continue ;;
    esac
    cp -R "$entry" "$DEST/"
  done
  ok "Copied from $SOURCE"
elif [[ -d "$DEST/.git" ]]; then
  git -C "$DEST" pull --ff-only || warn "Could not update automatically — continuing with the copy already here."
  ok "Up to date in $DEST"
elif [[ -e "$DEST" && -n "$(ls -A "$DEST" 2>/dev/null)" ]]; then
  die "$DEST already exists and is not a Wavesmith folder. Move it, or choose another place with --dir."
else
  git clone --branch "$REPO_REF" --depth 1 "$REPO_URL" "$DEST" || die "Could not download Wavesmith from $REPO_URL"
  ok "Downloaded to $DEST"
fi

RUNTIME="$DEST/.runtime"
ORIGINAL_PATH="$PATH"
export PATH="$RUNTIME/node/bin:$RUNTIME/node_modules/.bin:$HOME/.local/bin:$PATH"

# ── 3. Tools ─────────────────────────────────────────────────────────────────
say "Checking tools"
node_ok() { command -v node >/dev/null && [[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ]]; }

if node_ok; then
  ok "Node $(node --version)"
else
  # Official build from nodejs.org, checked against the published SHA-256.
  echo "  Fetching Node ($NODE_LINE)..."
  BASE="https://nodejs.org/dist/latest-$NODE_LINE.x"
  TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
  curl -fsSL "$BASE/SHASUMS256.txt" -o "$TMP/SHASUMS256.txt" || die "Could not reach nodejs.org"
  FILE="$(awk -v pat="-$NODE_OS-$NODE_ARCH.tar.gz\$" '$2 ~ pat {print $2}' "$TMP/SHASUMS256.txt" | head -1)"
  [[ -n "$FILE" ]] || die "nodejs.org has no Node build for $NODE_OS-$NODE_ARCH"
  curl -fsSL "$BASE/$FILE" -o "$TMP/$FILE" || die "Could not download $FILE"
  WANT="$(awk -v f="$FILE" '$2 == f {print $1}' "$TMP/SHASUMS256.txt")"
  if command -v sha256sum >/dev/null; then GOT="$(sha256sum "$TMP/$FILE" | awk '{print $1}')"
  else GOT="$(shasum -a 256 "$TMP/$FILE" | awk '{print $1}')"; fi
  [[ "$WANT" == "$GOT" ]] || die "The Node download did not match its published checksum — stopping."
  rm -rf "$RUNTIME/node"; mkdir -p "$RUNTIME/node"
  tar -xzf "$TMP/$FILE" -C "$RUNTIME/node" --strip-components 1
  node_ok || die "The downloaded Node does not run on this computer."
  ok "Node $(node --version) (kept in $RUNTIME)"
fi

if command -v pnpm >/dev/null; then
  ok "pnpm $(pnpm --version)"
else
  echo "  Fetching pnpm..."
  mkdir -p "$RUNTIME"
  npm install --prefix "$RUNTIME" --no-fund --no-audit --loglevel=error pnpm >/dev/null || die "Could not install pnpm"
  command -v pnpm >/dev/null || die "pnpm was installed but cannot be found"
  ok "pnpm $(pnpm --version) (kept in $RUNTIME)"
fi

# ── 4. Demo mode (optional) ──────────────────────────────────────────────────
if [[ $DEMO -eq 1 ]]; then
  [[ -f "$DEST/.env" ]] || cp "$DEST/.env.example" "$DEST/.env"
  grep -q '^MOCK_ENGINE=' "$DEST/.env" || printf '\n# Demo mode: set by install.sh --demo. Remove this line after `wavesmith setup`.\nMOCK_ENGINE=1\n' >> "$DEST/.env"
  ok "Demo mode switched on"
fi

# ── 5. Everything else ───────────────────────────────────────────────────────
if [[ " ${SETUP_ARGS[*]-} " == *" --no-engine "* ]]; then
  say "Setting up"
else
  say "Setting up (the music engine and its models are the long part — about 10 GB)"
fi
# stdin from /dev/null: when this script is piped into bash, nothing it starts
# may swallow the rest of it.
"$DEST/scripts/setup.sh" ${SETUP_ARGS[@]+"${SETUP_ARGS[@]}"} < /dev/null || die "Setup did not finish. Fix what it reported, then run this again — it picks up where it stopped."

# ── 6. The wavesmith command ─────────────────────────────────────────────────
say "Adding the wavesmith command"
mkdir -p "$HOME/.local/bin"
ln -sf "$DEST/bin/wavesmith" "$HOME/.local/bin/wavesmith"
ok "$HOME/.local/bin/wavesmith"
ON_PATH=1
case ":$ORIGINAL_PATH:" in *":$HOME/.local/bin:"*) ;; *) ON_PATH=0 ;; esac

# ── 7. Mac app ───────────────────────────────────────────────────────────────
if [[ "$OS" == "Darwin" ]]; then
  if command -v swiftc >/dev/null 2>&1; then
    say "Building Wavesmith.app"
    if "$DEST/scripts/build-mac-app.sh" --install < /dev/null; then
      ok "$HOME/Applications/Wavesmith.app"
    else
      warn "The app could not be built — the wavesmith command works without it."
    fi
  else
    warn "Skipping Wavesmith.app (needs Apple's command line tools: xcode-select --install)."
  fi
fi

say "Wavesmith is installed"
echo "  Start it:   wavesmith"
[[ "$OS" == "Darwin" && -d "$HOME/Applications/Wavesmith.app" ]] && echo "  Or open:    ~/Applications/Wavesmith.app"
echo "  Update it:  wavesmith update"
echo "  Your songs: $DEST/data/audio"
if [[ $ON_PATH -eq 0 ]]; then
  echo
  echo "  One more step: ~/.local/bin is not on your PATH yet. Add this line to ~/.zshrc or ~/.bashrc:"
  echo '    export PATH="$HOME/.local/bin:$PATH"'
  echo "  Until then, start Wavesmith with: $HOME/.local/bin/wavesmith"
fi
}

main "$@"
