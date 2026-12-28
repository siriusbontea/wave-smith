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

Type `wavesmith update`. It stops Wavesmith, gets the newest version, builds the page and the menu bar app again, and starts Wavesmith again if it was running. The songs and `.env` stay. When nothing is newer, it says so and stops nothing. While a song is being made, it changes nothing and says how to go on.

**The first update from a version before this one** needs one command more: `wavesmith start`, or `wavesmith open`. The old command does not see its own running copy on a Mac, so it updates underneath it. The new `start` sees that and restarts Wavesmith. The old command does not build the menu bar app either. The next newer version does, and so does the installer.

**If the old command answers `bad option: --experimental-strip-types`**, it found an old Node and can't run. Then:

```bash
cd ~/Wavesmith && git pull --ff-only && ./scripts/install.sh
```

What the command does by itself:

- **The record of the running copy is gone, or can't prove it any more:** `stop`, `start`, `open` and `update` find the copy by its process. They end it only when it is proven to be the app of this folder and the `wavesmith start` of this folder, proven too, is above it. A copy started by hand, one from another folder and one that is not proven are left alone, and the message says what to do.
- **A step fails:** the commit, the build and the packages from before are put back, and Wavesmith is started again if it was running. The library stays as it is, so a migration must only add. A changed file that git tracks is never written over, and neither is a new one, unless `.gitignore` names it: a version that brings a file of such a name replaces it.
- **The computer goes off during an update:** the build from before is still there, with the commit it belongs to. `wavesmith update` finishes the update, or goes back. `wavesmith start` builds what is missing, and names `wavesmith update` when that fails. When packages are missing too, `start`, `status`, `open` and `doctor` say so and give the installer line.
- **The files are newer than the build,** as after a first update that failed half-way, a failed installer or a `git pull` by hand: `wavesmith update` finishes the job, with packages, library and build, and `--check` does not say "up to date". `wavesmith start` builds first. Each build has a note of its commit. For one without a note, made by the older command or with `pnpm build`, the time of the build is compared with git's own list of when each version came into the folder. When neither proves anything, `update` builds once more, and `start` does not. Files that you changed without a commit are not looked at.
- **To build again on purpose,** run the installer. `wavesmith update` does nothing when nothing is newer and the build is proven to fit.
- **Control-C** ends an update as long as nothing was stopped or changed. After that it ends the step that is running, and the update goes back.
- **The origin can't be asked, or this copy can't be updated:** nothing is stopped or changed, and the message says why. `wavesmith update --check` only asks.
- **How it went** is in `wavesmith logs`, and in `update.json` in the state folder. For programs: `wavesmith update --check --json` and `wavesmith status --json`. `wavesmith update --background` returns at once and goes on by itself.

What was run, and what is only read from the code. The runs were on one Mac on 2026-12-27, in demo mode, in a separate home folder, with a git repository in a folder as the origin:

| Case | Basis |
|------|-------|
| The old `update` under a running copy of commit `6c7ce6e`, then `start` alone, and in a second run `open` alone | Run. The old command was called with Homebrew's Node, because the Node it finds first on that Mac is too old. The old installer has no demo mode, so its steps were typed one by one |
| `stop`, `start`, `open` or `update` with the record deleted | `update` was run, with a small server of another program on the same port at `::1`, which was left alone, and so was `stop`. `start` and `open` are covered by tests with stand-ins |
| A version that can't be built, with a copy running | Run. The commit and the build were the ones from before, and the page answered |
| A download, packages or a library step that fails | Tests with stand-ins |
| A first update from the old version that fails half-way (its packages step, without a connection), then `update` | Run on 2026-12-28 with the old command and a small stand-in for the app. The same after an installer that failed there. A library or build step that fails is only read from the code |
| `start` on files that are newer than the build, and with a version that can't be built | The first was run with the real app on 2026-12-28. Both were run with the stand-in, and then `update` went back |
| The menu bar app is built again | Run. Building it alone took 0.6 to 0.9 seconds, six times. It was not opened |
| The menu bar app is closed and opened again when it runs | Tests with stand-ins. Not run |
| The installer over a running copy | Run, in demo mode |
| `start`, `update` or the installer while a song is being made | Run, with songs of the demo engine |
| An update that is cut short, and a disk that is full | Run with a small stand-in for the app. The error of the full disk was put in by hand |
| The time zone changed since an older version started | Tests with stand-ins |
| The program that started the update is ended | Run, with a stand-in for the app |
| The real music engine is running during an update | Only read from the code |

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
