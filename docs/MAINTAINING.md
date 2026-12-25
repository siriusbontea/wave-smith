# Maintaining Wavesmith

For whoever changes and publishes Wavesmith. Using it is in the [README](../README.md) and in the Guide inside the app. Each section says whether it was run or is from reading the code.

## Move the install line to a new version

This section is from reading; the line has not been moved this way yet.

The line in the README's Quickstart fetches `scripts/install.sh` from one commit, not from the moving `main` branch. A change to the installer reaches new people only when that line is moved.

1. Commit and push the change to `scripts/install.sh`, and merge it.
2. In a second commit, put the hash of the first one into the line in the README. Change nothing else in it.
3. Open the address in that line in a browser. It must show the new installer.

Merge with a merge commit. A squash gives the commits new hashes, and the line would then point at a commit that is not on `main`.

The Homebrew installer inside `scripts/install.sh` has a pin of its own. The note at the top of that file says how to move it.

## Update a Mac that has Wavesmith already

Part of this was run and part is from reading. The table at the end of this section says which.

Before this version, the command did not recognise its own running copy on a Mac. `wavesmith update` then updates underneath it, and the open page asks for files that are gone. The songs stay. So, in this order:

1. Restart the Mac. That ends a copy that the old command can't stop. If **Launch at Login** is on, turn it off in the menu bar first.
2. `wavesmith update`
3. `wavesmith start`
4. If you turned **Launch at Login** off in step 1, turn it on again in the menu bar.

`wavesmith update` does not build the menu bar app again. The installer does: type `wavesmith stop`, then `cd ~/Wavesmith && ./scripts/install.sh`. After that, choose **Quit** in the menu bar and open Wavesmith.app again. Until then the menu bar app is the old one, which does nothing visible when `wavesmith start` or `wavesmith open` refuses.

**If the command answers `bad option: --experimental-strip-types`**, it found an old Node and can't update itself. Then, instead of step 2:

```bash
cd ~/Wavesmith
git pull --ff-only
./scripts/install.sh
```

**If it was updated while it was running**, `wavesmith start` says that the running Wavesmith is older. Type `wavesmith stop`, then `wavesmith start`. If the record of the running copy is gone too, the message names the process to end, but only when it is proven to be the Wavesmith of this folder. Otherwise it says to restart the computer.

What was run, and what is only read from the code:

| Case | Basis |
|------|-------|
| The old `update` under a running copy. Then the new `start`, which refuses, `stop`, and `start` | Run on one Mac on 2026-12-24, in demo mode, in a separate home folder. The old command was called with Homebrew's Node |
| The record gone: the message, the `kill` it names, and `start` | Run in the same way, but with a running copy of the new version, and with the record deleted by hand. Not run with an old copy |
| The record gone, with another program on the same port at `::1` | Run on one Mac on 2026-12-25 on port 3191, with a copy of the new version. Only Wavesmith was named, and the `kill` it named ended it |
| Restarting the Mac first, and **Launch at Login** off and on again | Read, not run |
| The menu bar app of the new version | Built, not opened. What its menu shows is from reading |
| `git pull --ff-only`, then `./scripts/install.sh` | Read, not run |

## Run the checks

The commands in the first block were run on one Mac on 2026-12-25, one after the other from a script, except the first line: the browser was there already.

None of this needs the music engine, a graphics card or a key. The first line is needed once.

```bash
pnpm exec playwright install chromium
export MOCK_ENGINE=1
pnpm build
pnpm typecheck
pnpm lint
pnpm test
pnpm exec playwright test
```

Build first: the browser tests use that build. They need port 3100. Stop Wavesmith before that if it runs from this folder, because the build replaces the one it is running from.

**One song through the API:** `./scripts/smoke.sh --demo`. Without `--demo` it needs the real engine. The demo run was run on one Mac on 2026-12-25; the run with the real engine was not.

**The installer on Linux**, in a Docker container, with the files as they are now:

```bash
./scripts/test-linux-install.sh
```

The last line is `LINUX-INSTALL: PASS`. This was run on one Mac on 2026-12-25, in a container for arm64. It took 21 minutes.

**The installer on a Mac**, in demo mode, in a separate home folder. It downloads about 1.4 GB of packages. It installs missing programs with Homebrew, for the whole Mac. It uses the last commit, so commit first:

```bash
T="$(mktemp -d)"
git clone --bare . "$T/mirror.git"
mkdir "$T/home"
try() { env -i HOME="$T/home" USER="$USER" TERM="$TERM" WAVESMITH_REPO="$T/mirror.git" \
  PATH="$T/home/.local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin" "$@"; }
try bash -c "cat scripts/install.sh | bash -s -- --demo"
try zsh -lc "wavesmith start --no-open"
try zsh -lc "wavesmith doctor"
try zsh -lc "wavesmith stop"
try zsh -lc "wavesmith uninstall"
```

Port 3000 must be free. Delete the folder `$T` afterwards.

This block was not run as printed. The same steps passed on one Mac on 2026-12-25, from a script that differed in this:

- The home folder and the temporary files were in a fixed folder on another disk. The copy to install from held changes that were not committed in the project.
- uv and Homebrew used other cache folders, and Homebrew did not update itself.
- A stand-in for `open` was first on the `PATH`, so that no browser window opened.
- The answers to the questions of `wavesmith uninstall` were piped in, not typed.

**Pictures:** after a screen has changed, take the Guide's and the README's again. See [Pictures in the Guide](../README.md#pictures-in-the-guide). Both `pnpm guide:shots` commands were run on one Mac on 2026-12-25.
