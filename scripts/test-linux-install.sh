#!/usr/bin/env bash
# scripts/test-linux-install.sh — install and use Wavesmith on a bare Ubuntu, in a container.
#
# Needs Docker and a network (Ubuntu packages, nodejs.org, npm, GitHub). Installs the files of
# this folder as they are now, also uncommitted ones: the container makes its own git repository
# from them. This folder is mounted read-only. Demo mode only: no engine, no models, no NVIDIA.
#
# WAVESMITH_TEST_CACHE=<folder>  keep npm packages there between runs. Unset: download everything.
#
# The last line is "LINUX-INSTALL: PASS", or "LINUX-INSTALL: FAIL <reason>".
set -uo pipefail

IMAGE="ubuntu:24.04"
LABEL="wavesmith-test"

# ── In the container, as root ────────────────────────────────────────────────
if [[ "${1:-}" == "--in-container" ]]; then
  # A space in the home folder is the harder case.
  HOME_DIR="/home/ada b"
  PERSON="ada"
  LOG=/tmp/step.log

  say() { printf '── %s\n' "$1"; }
  die() {
    printf '   last output:\n'
    tail -40 "$LOG" 2>/dev/null | sed 's/^/   | /'
    # The part the caller repeats on its last line.
    printf 'FAILED: %s\n' "$1"
    exit 1
  }
  # As the person, in a new login shell with nothing inherited: only what the installer put in the
  # shell's own files counts.
  person() {
    setpriv --reuid "$PERSON" --regid "$PERSON" --init-groups \
      env -i HOME="$HOME_DIR" USER="$PERSON" LOGNAME="$PERSON" SHELL=/bin/bash TERM=dumb \
      PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
      bash -lc "$1" >"$LOG" 2>&1 </dev/null
  }
  has() { grep -qF -- "$1" "$LOG" || die "$2: the output does not say \"$1\""; }
  lacks() { ! grep -qE -- "$1" "$LOG" || die "$2: the output says \"$(grep -m1 -oE -- "$1" "$LOG")\""; }
  listening() { grep -qiE ":$(printf '%04X' "$1") [0-9A-F]+:0000 0A" /proc/net/tcp /proc/net/tcp6; }
  # Node processes, and the programs that start them. Names only.
  left_running() { cat /proc/[0-9]*/comm 2>/dev/null | grep -cE '^(node|pnpm|next|MainThread)'; }
  wait_free() {
    local i
    for i in $(seq 1 50); do
      if ! listening "$1" && [[ "$(left_running)" -eq 0 ]]; then return 0; fi
      sleep 0.2
    done
    return 1
  }

  useradd --create-home --home-dir "$HOME_DIR" --shell /bin/bash "$PERSON" || exit 1

  say "A bare system, without administrator rights: a clear message, and nothing changed"
  if person "bash -s -- --demo < /src/scripts/install.sh"; then die "a bare system was accepted"; fi
  has "sudo apt-get update && sudo apt-get install -y curl ca-certificates git" "bare system"
  [[ ! -e "$HOME_DIR/Wavesmith" && ! -e "$HOME_DIR/.local" ]] || die "the refused install left files"

  say "As root it installs the packages itself, and stops at a folder that is not Wavesmith"
  mkdir /root/other
  if HOME=/root WAVESMITH_HOME=/root/other bash /src/scripts/install.sh --demo >"$LOG" 2>&1; then die "another folder was accepted"; fi
  has "is not a Wavesmith checkout" "another folder"
  command -v git >/dev/null && command -v curl >/dev/null || die "the packages were not installed"
  [[ -z "$(ls -A /root/other)" ]] || die "the other folder was changed"

  say "A git repository from the files of this folder"
  mkdir /srv/wave-smith
  git -C /src -c safe.directory=/src ls-files -z --cached --others --exclude-standard |
    (cd /src && while IFS= read -r -d '' file; do [[ ! -e "$file" ]] || printf '%s\0' "$file"; done) |
    tar -C /src --null -T - -cf - | tar -C /srv/wave-smith --no-same-owner -xf - || die "copying the files"
  git -C /srv/wave-smith init -q -b main &&
    git -C /srv/wave-smith add -A &&
    git -C /srv/wave-smith -c user.name=test -c user.email=test@example.invalid commit -qm test || die "making the repository"
  chown -R "$PERSON:" /srv/wave-smith
  # One archive, because Docker on a Mac is slow with many small files. pnpm checks each package again.
  STORE="$HOME_DIR/.local/share/pnpm"
  if [[ -f /cache/pnpm-store.tar ]]; then
    mkdir -p "$STORE" && tar -xf /cache/pnpm-store.tar -C "$STORE" && chown -R "$PERSON:" "$HOME_DIR/.local"
  fi

  say "The full installer: it says that the engine was never run here, and asks in a terminal. Nothing is downloaded"
  # ffmpeg is missing and this person may not install it, so the run without a question ends right after the notice.
  if person "WAVESMITH_HOME=~/Full bash -s < /src/scripts/install.sh"; then die "the full installer went on without ffmpeg"; fi
  has "Nobody has run the music engine on Linux yet." "the full installer"
  has "about 15 GB of models, in two parts" "the full installer"
  has "run the installer with --demo" "the full installer"
  lacks 'Download the music engine now' "the full installer without a terminal"
  has "sudo apt-get install -y ffmpeg" "the full installer"
  if person "(sleep 4; echo n; sleep 2) | WAVESMITH_HOME=~/Full script -qec 'cat /src/scripts/install.sh | bash' /dev/null"; then die "the full installer went on after n"; fi
  has "Download the music engine now? [y/N]" "the full installer in a terminal"
  has "Nothing was downloaded, and nothing was changed." "the full installer after n"
  lacks 'apt-get' "the full installer after n"
  [[ ! -e "$HOME_DIR/Full" && ! -e "$HOME_DIR/.local/share/wavesmith" ]] || die "the full installer left files after n"

  say "The two lines of the README, with an old Node on the system"
  mkdir -p /opt/old-node && printf '#!/bin/sh\n[ "$1" = "-e" ] && exit 1\necho v18.19.1\n' >/opt/old-node/node
  chmod +x /opt/old-node/node && ln -s /opt/old-node/node /usr/local/bin/node
  person "git clone /srv/wave-smith ~/Wavesmith && cd ~/Wavesmith && ./scripts/install.sh --demo" || die "the install failed"
  has "Downloading Node.js 22 for Wavesmith" "install"
  has "Both are only for a Mac" "install"
  has "Wavesmith is installed." "install"
  lacks 'brew|Homebrew' "install"
  grep "Using Node\|Using pnpm" "$LOG"
  du -shc "$HOME_DIR/Wavesmith" "$HOME_DIR/.local/share/wavesmith" | sed 's/^/   /'
  if [[ -d /cache && ! -f /cache/pnpm-store.tar ]]; then tar -cf /cache/pnpm-store.tar -C "$STORE" .; fi
  [[ ! -e "$HOME_DIR/.bash_profile" ]] || die "a new .bash_profile would hide the person's .profile"

  say "wavesmith start, from a new shell"
  person "wavesmith start" || die "wavesmith start"
  has "Wavesmith is ready at http://127.0.0.1:3000" "start"
  lacks 'not installed' "start"
  curl -fsS http://127.0.0.1:3000/api/health >"$LOG" 2>&1 || die "health does not answer"
  has '"mockEngine":true' "health"
  curl -fsS http://127.0.0.1:3000/guide -o /tmp/guide.html || die "the Guide does not answer 200"
  grep -q "0100007F:0BB8" /proc/net/tcp || die "port 3000 is not on 127.0.0.1"
  ! grep -qE " (00000000|0+):0BB8 [0-9A-F]+:0000 0A" /proc/net/tcp /proc/net/tcp6 || die "port 3000 is open to the network"

  say "A song"
  forge() {
    curl -fsS -X POST http://127.0.0.1:3000/api/generate -H 'Origin: http://127.0.0.1:3000' -H 'X-Wavesmith-Request: 1' \
      -H 'Content-Type: application/json' -d '{"prompt":"a calm piano song","variations":1}' >"$LOG" 2>&1 || die "forge was refused"
    local id i
    id="$(grep -oE '"jobId":"[^"]+"' "$LOG" | cut -d'"' -f4)"
    [[ -n "$id" ]] || die "forge gave no job"
    for i in $(seq 1 60); do
      curl -fsS http://127.0.0.1:3000/api/jobs >"$LOG" 2>&1 || die "the queue does not answer"
      if grep -oE "\"id\":\"$id\"[^}]*\"status\":\"[a-z]+\"" "$LOG" | grep -q succeeded; then return 0; fi
      sleep 0.5
    done
    die "the song did not finish"
  }
  songs() { curl -fsS http://127.0.0.1:3000/api/songs | grep -oE '"title":' | wc -l; }
  forge
  made="$(songs)"
  [[ "$made" -ge 1 ]] || die "the song is not in the library"

  say "status, doctor, a second start, login"
  person "wavesmith status" || die "status"
  has "Wavesmith is running." "status"
  person "wavesmith doctor" || die "doctor finds a problem in a good install"
  has "Demo mode does not need it." "doctor"
  lacks 'FAIL|brew|Homebrew' "doctor"
  person "wavesmith start" || die "a second start"
  has "already running" "a second start"
  person "wavesmith open" || die "open, without a desktop"
  if person "wavesmith login on"; then die "login on was accepted"; fi
  has "only available on macOS" "login"

  say "The installer stops a running Wavesmith itself, and starts it again at the end"
  # The line the app shows, read from the Guide as the computer itself sees it.
  line="$(sed -e 's/<!-- -->//g' /tmp/guide.html | grep -oE 'data-testid="guide-setup-command"><code>[^<]+' | head -1 | sed -e 's/.*<code>//' -e 's/&amp;/\&/g' -e "s/&#x27;/'/g")"
  printf '   %s\n' "$line"
  [[ "$line" == "cd ~/Wavesmith && ./scripts/install.sh" ]] || die "the line in the Guide is not the expected one"
  person "$line" || die "the installer over a running Wavesmith"
  has "==> Stopping Wavesmith" "a running Wavesmith"
  has "Wavesmith is installed, and it is running again." "a running Wavesmith"
  [[ "$(songs)" == "$made" ]] || die "the song is gone after the installer ran over a running Wavesmith"

  say "wavesmith update: nothing newer, then a newer version, with Wavesmith running"
  person "wavesmith update --check" || die "update --check"
  has "Wavesmith is up to date." "update --check"
  person "wavesmith update" || die "update with nothing newer"
  has "Wavesmith is up to date." "update with nothing newer"
  lacks 'Stopping|pnpm' "update with nothing newer"
  person "cd /srv/wave-smith && echo next >next-version.txt && git add -A && git -c user.name=test -c user.email=test@example.invalid commit -qm next" || die "a newer version"
  person "wavesmith update --check" || die "update --check with a newer version"
  has "A newer version is available, from " "update --check with a newer version"
  person "wavesmith update --no-open" || die "update"
  has "Wavesmith is updated, and it is running again." "update"
  lacks 'menu bar' "update"
  [[ -e "$HOME_DIR/Wavesmith/next-version.txt" && ! -e "$HOME_DIR/Wavesmith/.next-before-update" ]] || die "the update did not arrive, or left the old build"
  [[ "$(songs)" == "$made" ]] || die "the song is gone after the update"
  grep -q '"status":"updated"' "$HOME_DIR/.local/state/wavesmith/update.json" || die "the update left no record"

  say "A record that a corrected clock no longer proves is kept, and nothing is stopped"
  record="$HOME_DIR/.local/state/wavesmith/wavesmith.pid"
  grep -q "\"startedAt\":\"$(cat /proc/sys/kernel/random/boot_id):" "$record" || die "the record does not name this boot"
  cp -p "$record" /tmp/record
  sed -E -i "s/\"[0-9a-f-]{36}:/\"$(($(awk '/^btime /{print $2}' /proc/stat) - 1)):/g" "$record"
  if person "wavesmith stop"; then die "stop did not say that it is not sure"; fi
  has "Wavesmith may still be running." "a corrected clock"
  has "end it: kill " "a corrected clock"
  [[ -e "$record" ]] && listening 3000 || die "the record or the app is gone after a corrected clock"
  if person "$line"; then die "the installer ran under a copy that may be running"; fi
  has "It is not certain whether this Wavesmith is running" "a corrected clock"
  cp -p /tmp/record "$record"

  say "stop leaves nothing"
  person "wavesmith stop" || die "stop"
  has "Wavesmith stopped." "stop"
  wait_free 3000 || die "$(left_running) processes are left after stop"

  say "A program that only has the recorded number is not stopped"
  sleep 300 &
  other=$!
  state="$HOME_DIR/.local/state/wavesmith"
  printf '{"supervisorPid":%s,"enginePid":%s,"appPid":%s,"port":3000,"startedAt":"1:1","engineStartedAt":"1:1","appStartedAt":"1:1"}\n' \
    "$other" "$other" "$other" >"$state/wavesmith.pid"
  printf '%s\n1:1\npnpm dev --hostname 127.0.0.1\n' "$other" >"$state/setup-ui.pid"
  HOME="$HOME_DIR" "$HOME_DIR/Wavesmith/scripts/wavesmith" stop >"$LOG" 2>&1 || die "stop with an old record"
  has "Wavesmith is not running." "stop with an old record"
  kill -0 "$other" 2>/dev/null || die "stop ended another program"
  kill "$other"
  chown -R "$PERSON:" "$HOME_DIR/.local/state"

  say "The page of a failed setup on port 3000: start says what works, and it does work"
  person "~/Wavesmith/scripts/setup-ui.sh start" || die "the setup page"
  for _ in $(seq 1 100); do listening 3000 && break; sleep 0.2; done
  listening 3000 || die "the setup page did not open"
  if person "wavesmith start"; then die "start ignored the setup page"; fi
  has "The page of a setup that did not finish is still open on port 3000." "start"
  person "wavesmith stop" || die "stop with a setup page"
  has "The setup page is closed." "stop with a setup page"
  wait_free 3000 || die "the setup page is still there after stop"

  say "The line the app shows, with that page open again, and with the song kept"
  person "~/Wavesmith/scripts/setup-ui.sh start" || die "the setup page"
  for _ in $(seq 1 100); do listening 3000 && break; sleep 0.2; done
  listening 3000 || die "the setup page did not open before the second install"
  person "$line" || die "the second install"
  has "Updating $HOME_DIR/Wavesmith" "the second install"
  has "This is demo mode" "the second install"
  lacks 'Downloading (Node|pnpm)' "the second install"
  wait_free 3000 || die "the second install left the setup page open"
  [[ "$(grep -c '^# Wavesmith$' "$HOME_DIR/.profile")" -eq 1 ]] || die "the second install wrote the profile line again"
  person "wavesmith start --no-open" || die "start after the second install"
  [[ "$(songs)" == "$made" ]] || die "the second install lost a song"
  forge
  person "wavesmith stop" || die "stop after the second install"
  wait_free 3000 || die "processes are left after the second stop"

  say "The installer updates its own Node, and keeps the old one when it can not"
  tools="$HOME_DIR/.local/share/wavesmith"
  newest="$("$tools/bin/node" --version)"
  arch="$(uname -m | sed -e 's/aarch64/arm64/' -e 's/x86_64/x64/')"
  # The layout of the first installer for Linux: one folder without a version.
  old="node-v22.13.0-linux-$arch.tar.gz"
  (cd /tmp && curl -fsSLO "https://nodejs.org/dist/v22.13.0/$old" && curl -fsSL https://nodejs.org/dist/v22.13.0/SHASUMS256.txt | grep " $old\$" | sha256sum -c --quiet) ||
    die "downloading the old Node for this test"
  mkdir "$tools/node" && tar -xzf "/tmp/$old" -C "$tools/node" --strip-components 1 --no-same-owner
  rm -rf "$tools"/node-v* && ln -sfn "$tools/node/bin/node" "$tools/bin/node" && chown -hR "$PERSON:" "$tools"
  person "export https_proxy=http://127.0.0.1:9; $line" || die "an install without nodejs.org"
  has "Node stays at v22.13.0." "an install without nodejs.org"
  [[ "$("$tools/bin/node" --version)" == "v22.13.0" ]] || die "the old Node is gone, without a new one"
  person "$line" || die "an install that updates Node"
  has "Updated Wavesmith's own Node from v22.13.0 to $newest" "an install that updates Node"
  [[ "$("$tools/bin/node" --version)" == "$newest" && ! -e "$tools/node" ]] || die "Node was not updated"
  ! compgen -G "$tools/download.*" >/dev/null || die "a download is left"

  say "A song library built for another Node: start refuses, doctor says so, the installer repairs it"
  library="$(find "$HOME_DIR/Wavesmith/node_modules/.pnpm" -path '*better-sqlite3/build/Release/better_sqlite3.node' | head -1)"
  # Not written into: pnpm may share this file with its store.
  mv "$library" /tmp/library && echo broken >"$library" && chown "$PERSON:" "$library"
  if person "wavesmith start --no-open"; then die "start with a broken library"; fi
  has "The song library does not open with this Node" "start with a broken library"
  if person "wavesmith doctor"; then die "doctor with a broken library"; fi
  has "FAIL  Song library" "doctor with a broken library"
  person "$line" || die "the installer with a broken library"
  person "wavesmith doctor" || die "doctor after the repair"

  say "WAVESMITH_HOME without a whole path: a plain message, and no waiting for ever"
  for folder in Wave2 '~/Music/Wavesmith'; do
    code=0
    person "cd ~ && WAVESMITH_HOME='$folder' timeout 60 bash ~/Wavesmith/scripts/install.sh --demo" || code=$?
    [[ "$code" -eq 1 ]] || die "WAVESMITH_HOME=$folder ended with $code"
    has "WAVESMITH_HOME is $folder. Write the whole path of the folder" "WAVESMITH_HOME=$folder"
    grep -m1 "WAVESMITH_HOME is" "$LOG" | sed 's/^/   /'
  done
  [[ ! -e "$HOME_DIR/Wave2" && ! -e "$HOME_DIR/Music" ]] || die "a folder was made for a refused WAVESMITH_HOME"

  say "A copy without .git (a ZIP file) is used where it is"
  mv "$HOME_DIR/Wavesmith/.git" /tmp/git-folder
  person "cd ~/Wavesmith && ./scripts/install.sh" || die "a copy without .git"
  has "It has no .git folder" "a copy without .git"
  mv /tmp/git-folder "$HOME_DIR/Wavesmith/.git"

  say "uninstall, as root, refuses folders of the system and of the person"
  mkdir -p /opt/precious && touch /opt/precious/keep
  ln -s / "$HOME_DIR/wavesmith-link"
  cp -a "$HOME_DIR/.local" /tmp/local
  for target in / /etc /opt/precious "$HOME_DIR" "$HOME_DIR/wavesmith-link" "$HOME_DIR/Wavesmith/../../.."; do
    if HOME="$HOME_DIR" DATA_DIR="$target" "$HOME_DIR/Wavesmith/scripts/wavesmith" uninstall --delete-data >"$LOG" 2>&1; then
      die "uninstall accepted $target"
    fi
    has "Refusing to delete" "uninstall $target"
    # It did remove the installer's own Node, as it should. The next one needs it.
    [[ ! -e "$HOME_DIR/.local/share/wavesmith" ]] || die "uninstall $target left the installer's tools"
    cp -a /tmp/local/. "$HOME_DIR/.local/"
  done
  [[ -e /etc/passwd && -e /opt/precious/keep && -e "$HOME_DIR/Wavesmith/data/wavesmith.db" ]] || die "uninstall deleted something it refused"

  say "uninstall keeps the songs"
  person "wavesmith uninstall" || die "uninstall"
  [[ -e "$HOME_DIR/Wavesmith/data/wavesmith.db" ]] || die "uninstall deleted the songs"
  [[ ! -e "$HOME_DIR/.local/bin/wavesmith" && ! -e "$HOME_DIR/.local/share/wavesmith" && ! -e "$HOME_DIR/.local/state/wavesmith" ]] ||
    die "uninstall left its own files"
  ! grep -q "Wavesmith" "$HOME_DIR/.profile" "$HOME_DIR/.bashrc" || die "uninstall left its lines in the shell's files"

  say "A second install, with the songs in ~/.local/share/wavesmith/data on an export line: the installer refuses, uninstall keeps them after n"
  person "$line" || die "installing after uninstall"
  songs_dir="$HOME_DIR/.local/share/wavesmith/data"
  # uninstall in a real terminal. Each answer comes 4 seconds after the last one.
  answer() {
    person "(sleep 4; echo $1; sleep 4; echo $2; sleep 2) | script -qec 'wavesmith uninstall; echo ended with \$? after \$SECONDS seconds' /dev/null" || die "uninstall in a terminal"
    grep -oE 'ended with 0 after ([7-9]|[1-9][0-9]) seconds' "$LOG" | sed 's/^/   /' | grep . || die "uninstall did not wait for the answers $1 and $2"
    has "Delete the music engine and its models" "uninstall in a terminal"
  }
  printf 'export DATA_DIR="%s"\n' "$songs_dir" >>"$HOME_DIR/Wavesmith/.env"
  if person "$line"; then die "the installer accepted songs in its own folder"; fi
  has "That folder is for the tools and the log of Wavesmith" "songs in the tools folder"
  person "wavesmith start --no-open" || die "start with another data folder"
  forge
  person "wavesmith stop" || die "stop with another data folder"
  song="$(find "$songs_dir/audio" -type f -size +0 | head -1)"
  [[ -n "$song" ]] || die "the song is not in the other data folder"
  answer n n
  has "Delete your songs in $songs_dir (" "uninstall with two times no"
  has "(nothing there)? [y/N]" "uninstall with two times no"
  has "stays, because there is more in it than Wavesmith's own files: data" "uninstall with two times no"
  has "The Wavesmith folder stays: $HOME_DIR/Wavesmith (" "uninstall with two times no"
  has "Your songs and the library: $songs_dir (" "uninstall with two times no"
  has "This line removes the Wavesmith folder and your songs and the library for good. YOUR SONGS GO TOO. Everything else named above stays:" "uninstall with two times no"
  has "Packages that pnpm downloaded: $HOME_DIR/.local/share/pnpm/store (" "uninstall with two times no"
  lacks 'Deleting' "uninstall with two times no"
  [[ -s "$song" && -s "$songs_dir/wavesmith.db" ]] || die "uninstall deleted a song after no"
  printf '   still there: %s\n' "$song"
  [[ ! -e "$HOME_DIR/.local/share/wavesmith/bin" && ! -e "$HOME_DIR/.local/bin/wavesmith" ]] || die "uninstall left the tools"
  mv "$songs_dir" "$HOME_DIR/Wavesmith-files"
  sed -i '/^export DATA_DIR=/d' "$HOME_DIR/Wavesmith/.env"

  say "uninstall in a terminal, y for the songs and n for the models"
  person "$line" || die "installing before y"
  person "mkdir -p ~/Wavesmith/engine/ACE-Step-1.5/checkpoints && touch ~/Wavesmith/engine/ACE-Step-1.5/checkpoints/model" || die "the stand-in for the models"
  [[ -n "$(find "$HOME_DIR/Wavesmith/data/audio" -type f | head -1)" ]] || die "there is no song to delete"
  answer y n
  has "Deleting your songs in $HOME_DIR/Wavesmith/data." "uninstall with y for the songs"
  has "Your songs, the library and the keys saved in Settings: $HOME_DIR/Wavesmith/data" "uninstall with y for the songs"
  has "The Node, pnpm and uv that the installer downloaded: " "uninstall with y for the songs"
  lacks 'YOUR SONGS|Homebrew' "uninstall with y for the songs"
  sed -n '/^Removed:/,$p' "$LOG" | sed 's/^/   | /'
  [[ ! -e "$HOME_DIR/Wavesmith/data" ]] || die "the songs are still there after y"
  [[ -e "$HOME_DIR/Wavesmith/engine/ACE-Step-1.5/checkpoints/model" ]] || die "the models are gone after n"
  [[ -e "$HOME_DIR/Wavesmith-files/wavesmith.db" ]] || die "uninstall deleted songs in another folder"

  say "The engine's environment has no Mac-only planning backend"
  person "$line" || die "installing for the engine's environment"
  # The line of the Guide that leaves demo mode, then a stand-in for the engine that writes down what it gets.
  leave="$(sed -e 's/<!-- -->//g' /tmp/guide.html | grep -oE 'data-testid="guide-leave-demo"><code>[^<]+' | head -1 | sed -e 's/.*<code>//' -e 's/&amp;/\&/g' -e "s/&#x27;/'/g")"
  printf '   %s\n' "$leave"
  person "$leave" || die "the line that leaves demo mode"
  ! grep -q '^MOCK_ENGINE=' "$HOME_DIR/Wavesmith/.env" || die "demo mode is still on"
  grep -q '^# Demo mode' "$HOME_DIR/Wavesmith/.env" || die "more than one line is gone from .env"
  person "mkdir -p ~/Wavesmith/engine/ACE-Step-1.5/.venv/bin && cd ~/Wavesmith/engine/ACE-Step-1.5/.venv/bin && printf '#!/bin/sh\\n' > acestep-api && chmod +x acestep-api &&
    printf '#!/bin/bash\\necho \"\$*\" > ~/engine-env\\nenv >> ~/engine-env\\nexec sleep 300\\n' > ~/.local/share/wavesmith/bin/uv && chmod +x ~/.local/share/wavesmith/bin/uv" || die "the stand-in for the engine"
  person "wavesmith start --no-open" || die "start with the stand-in for the engine"
  cp "$HOME_DIR/engine-env" "$LOG" 2>/dev/null || die "the engine was not started"
  has "run acestep-api" "the engine's environment"
  has "TOKENIZERS_PARALLELISM=false" "the engine's environment"
  lacks 'ACESTEP_LM_BACKEND|mlx' "the engine's environment"
  printf '   %s\n' "$(grep -E '^(ACESTEP|TOKENIZERS)' "$LOG" | tr '\n' ' ')"
  person "wavesmith stop" || die "stop with the stand-in for the engine"
  wait_free 3000 || die "processes are left after the engine's stop"

  say "A hosted engine, with the lines of docs/LINUX_CUDA.md, up to the choice in Settings. No song is sent"
  rm -rf "$HOME_DIR/Wavesmith/engine"
  recipe="$(awk '/^## With a hosted music engine/ { on = 1 } on && /^```$/ { exit } on && code { print } on && /^```bash/ { code = 1 }' "$HOME_DIR/Wavesmith/docs/LINUX_CUDA.md")"
  printf '%s\n' "$recipe" | sed 's/^/   /'
  [[ "$(printf '%s\n' "$recipe" | wc -l)" -eq 3 && "$recipe" == "sudo apt-get update && sudo apt-get install -y ffmpeg"* ]] || die "the recipe for a hosted engine is not the expected one"
  # This container has no sudo. The first line is root's part.
  DEBIAN_FRONTEND=noninteractive bash -c "$(printf '%s\n' "$recipe" | head -1 | sed 's/sudo //g')" >"$LOG" 2>&1 </dev/null || die "installing ffmpeg"
  person "$(printf '%s\n' "$recipe" | tail -2)" || die "the recipe for a hosted engine"
  person "wavesmith start --no-open" || die "start for a hosted engine"
  has "choose a hosted music engine in Settings" "start for a hosted engine"
  setting() {
    curl -fsS -X PATCH http://127.0.0.1:3000/api/settings -H 'Origin: http://127.0.0.1:3000' -H 'X-Wavesmith-Request: 1' \
      -H 'Content-Type: application/json' -d "$1" >"$LOG" 2>&1 || die "the setting $1"
  }
  setting '{"musicEngine":"elevenlabs"}'
  curl -fsS http://127.0.0.1:3000/api/health >"$LOG" 2>&1 || die "health with a hosted engine"
  has '"mockEngine":false' "health with a hosted engine"
  has '"id":"elevenlabs"' "health with a hosted engine"
  person "wavesmith doctor" && die "doctor finds no missing key"
  has "but there is no key for it" "doctor with a hosted engine"
  has "OK    ffmpeg" "doctor with a hosted engine"
  person "wavesmith stop" || die "stop with a hosted engine"
  wait_free 3000 || die "processes are left after the last stop"
  printf 'ALL-OK\n'
  exit 0
fi

# ── On this computer ─────────────────────────────────────────────────────────
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$(mktemp)"
NAME="wavesmith-test-$$"
STARTED="$(date +%s)"

finish() {
  docker rm -f "$NAME" >/dev/null 2>&1
  rm -f "$OUT"
}
trap finish EXIT
trap 'exit 130' INT TERM

if ! docker info >/dev/null 2>&1; then
  echo "LINUX-INSTALL: FAIL Docker is not running"
  exit 1
fi

cache=()
if [[ -n "${WAVESMITH_TEST_CACHE:-}" ]]; then
  mkdir -p "$WAVESMITH_TEST_CACHE" && cache=(-v "$WAVESMITH_TEST_CACHE:/cache")
fi

# --init ends processes whose parent is gone, as a real system does.
docker run --rm --init --name "$NAME" --label "$LABEL" -v "$ROOT:/src:ro" ${cache[@]+"${cache[@]}"} \
  "$IMAGE" bash /src/scripts/test-linux-install.sh --in-container 2>&1 | tee "$OUT"

echo "Took $(($(date +%s) - STARTED)) seconds, on $(docker image inspect --format '{{.Os}}/{{.Architecture}}' "$IMAGE")."
if [[ "$(tail -1 "$OUT")" == "ALL-OK" ]]; then
  echo "LINUX-INSTALL: PASS"
  exit 0
fi
reason="$(grep '^FAILED: ' "$OUT" | tail -1)"
echo "LINUX-INSTALL: FAIL ${reason#FAILED: }"
exit 1
