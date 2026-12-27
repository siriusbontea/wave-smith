# Linux and NVIDIA

> **The music engine has not been run on Linux, and nothing here has been run on an NVIDIA card.**
> The app, its installer and the `wavesmith` command were tested in demo mode only, as listed below.

## What was tested

`scripts/test-linux-install.sh` on 2026-12-24, in a new **Ubuntu 24.04** container on an **ARM** processor (Docker Desktop on a Mac with Apple Silicon), from the files of this repository, in **demo mode**:

- **A system without curl and git, and without administrator rights:** the installer names the line to type, stops, and changes nothing. As root it installs the packages itself.
- **The lines of the README**, as a normal user, with a stand-in for an old Node 18 on the system (a small script that gives that version) and a space in the name of the home folder. The installer brings its own Node 22 and pnpm.
- **`wavesmith`** `start`, `status`, `open`, `doctor`, `stop` and `uninstall`. The page listens on 127.0.0.1 only. The Guide opens, a demo song is made, and `stop` leaves no process.
- **The full installer** (without `--demo`): it says that the engine was never run on Linux and names the hosted engine. In a terminal it asks before it downloads, and "n" changes nothing. Nothing was downloaded for this test.
- **A hosted engine, up to the choice in Settings:** the lines [below](#with-a-hosted-music-engine), with `ffmpeg`. No song was made with one.
- **The installer again**, with the line the app shows, with songs in the library and the page of a failed setup still open. The songs stay. A copy without `.git` (a ZIP file) is used where it is.
- **Its own Node:** the installer replaces an older private Node 22.13.0 with the newest 22, and keeps the old one when nodejs.org cannot be reached.
- **Songs in `~/.local/share/wavesmith/data`**, set with `export DATA_DIR=...`: the installer refuses that folder. When it is set afterwards, `uninstall` with "n" to both questions keeps the songs.
- **The questions of `uninstall`** in a terminal, answered after 4 seconds, with the size of each folder: "n" keeps the songs, and "y" deletes them and leaves the models. At the end it lists what it removed and what stays.
- **A song library built for another Node**, with a damaged file in its place: `start` refuses, `doctor` names it, and the installer repairs it.
- **`WAVESMITH_HOME` without a whole path** (`Wave2`, or `~/...` in quotes): the installer stops with a message.
- **The engine's environment**, with a stand-in for the engine: no planning backend that only a Mac has.
- **A clock that was corrected:** with a record that no longer proves which process is Wavesmith's, `stop` stops nothing and keeps the record.
- **What must not happen:** `stop` does not end another program that has a recorded process number. `uninstall`, run as root, refuses `/`, `/etc`, the home folder, a link to `/`, and a path with `..`.

Tried by hand in the same kind of container on the same day: no network, a full disk, a read-only home folder, an interrupted download, a Node 24 of the person's own that is removed later, and a link as the folder `~/Wavesmith`. The full installer (without `--demo`) was run as far as the engine's Python packages, with downloads switched off for that step: it stopped there with a message, and `wavesmith stop` closed the setup page.

## What was not tested

- The music engine and its models on Linux: installing them, speed, memory. There are no Linux numbers in this repository.
- NVIDIA, AMD and Intel graphics cards, and any other hardware than the container above. **Intel and AMD processors (x86_64)** were tried only under emulation on the ARM computer. There, `wavesmith status` and `stop` did not recognise the running copy. The emulator is the most likely reason, because the system then names the emulator as the program. It is untested on a real machine. When that happens, `stop` now says which process it is unsure about, and keeps its record.
- Stems, notes files and lyric timing with the real tools.
- Any other distribution, a real desktop, WSL, and `wavesmith update` against GitHub.
- Phone access from Linux.

## What you need

- **Debian or Ubuntu:** `curl`, `ca-certificates`, `git`, and for the engine `ffmpeg`. If you are root, or `sudo` works without a password, the installer gets them with `apt-get`. Otherwise it prints the line to type and stops. It never asks for a password.
- **Other distributions:** install `curl`, `git`, `tar`, `gzip` and `ffmpeg` with your package manager first. The installer does the rest in your home folder. The system needs glibc 2.28 or newer, and `bash`. Alpine, other systems with musl, and systems without bash are not supported.
- A 64-bit Intel, AMD or ARM processor.
- About 3 GB of free space for demo mode. For the engine the installer asks for 25 GB. That figure comes from a Mac, and NVIDIA's libraries probably need more.

## Install

```bash
sudo apt-get update && sudo apt-get install -y curl ca-certificates git
git clone https://github.com/siriusbontea/wave-smith.git ~/Wavesmith
cd ~/Wavesmith && ./scripts/install.sh --demo
```

Then open a new terminal window and type `wavesmith start`. No Homebrew, no menu bar app and no launch at login: the last two are only for a Mac, and the installer says that it skips them.

Which folder it works on: `WAVESMITH_HOME` if that is set, otherwise the copy the script is in, otherwise `~/Wavesmith`. `WAVESMITH_HOME` must be a whole path that starts with `/`. Run it without `sudo`.

**One copy for each account.** Two copies would share the command and the folder with Node and pnpm, so uninstalling one breaks the other. If that happened, run the installer in the copy that is left.

Your songs (`DATA_DIR`) and the engine (`ENGINE_DIR`) cannot be in `~/.local/share/wavesmith` or `~/.local/state/wavesmith`, and neither can Wavesmith itself. Those two folders belong to the installer and the log, and uninstall removes Wavesmith's own files in them. Anything else in there would stay, but it is no place for your songs. The installer stops and says so. `~/Wavesmith-files` is a good place. In `.env`, write that folder as a whole path or with `$HOME`, not with `~`.

### What it puts where

| Place | What |
|---|---|
| `~/Wavesmith` | The app, your songs in `data/`, and later the engine |
| `~/.local/share/wavesmith` | Node, pnpm and uv, for Wavesmith only. A new enough Node or uv of your own is used instead, through a link here |
| `~/.local/bin/wavesmith` | The command |
| `~/.local/state/wavesmith` | The log and the process numbers |
| `~/.profile`, `~/.bashrc` | Two lines that put `~/.local/bin` on the PATH. Also `~/.zshrc`, `~/.bash_profile` and `~/.bash_login` if you use them |

`wavesmith uninstall` removes all of these except the first. From the folders in `~/.local/share` and `~/.local/state` it removes only what Wavesmith put there. Anything else stays, and is named. pnpm keeps downloaded packages in `~/.local/share/pnpm`, which other projects may use too, so that stays, like the downloads of uv. At the end uninstall names these folders with their size.

### What is checked before it runs

- **Node** comes from nodejs.org over HTTPS and must match the SHA-256 in the `SHASUMS256.txt` beside it. That catches a damaged or cut-off download. It does not prove who made the file: whoever could change the file on nodejs.org could change the list too. The list's signature is not checked.
- **Updates of Node:** each time the installer runs, and only then, it compares its own Node with that list. A newer Node 22 is downloaded, checked in the same way and tried before it takes the place of the old one. Without a connection, or when anything goes wrong, the old one stays and the installer says so. `wavesmith update` does not update Node, and a Node that you installed yourself is never touched.
- **pnpm and uv** must match a sum written in `scripts/install.sh`. A file that is changed later at its source is refused.
- **The app's packages** are checked by pnpm against `pnpm-lock.yaml`. One of them, `better-sqlite3`, then downloads a ready-made program from its GitHub release over HTTPS, without a sum. This is the same on a Mac.

## Try the music engine (never run)

In `~/Wavesmith/.env`, delete the line `MOCK_ENGINE=1`. Then:

```bash
wavesmith stop
cd ~/Wavesmith && ./scripts/install.sh
```

This adds `ffmpeg` and uv, and then runs `scripts/setup.sh`, with the same steps as on a Mac: ACE-Step 1.5 at the version in [ENGINE_NOTES.md](ENGINE_NOTES.md), its Python packages with `uv sync`, about 15 GB of models in two parts (10 GB to make songs, then 5 GB to make them longer), and the audio tools. On a Mac the Python packages take 1.4 GB; on Linux nobody has measured them. Before that, the installer says that the engine was never run on Linux. In a terminal it asks whether to go on. The engine's own `pyproject.toml` lists packages with CUDA for Linux on Intel, AMD and ARM processors.

`ACESTEP_LM_BACKEND=mlx` is only set on a Mac, also by `wavesmith start`. Elsewhere the engine chooses `vllm` or `pt` by itself. Its installation notes use `pt` for AMD cards. To choose, set `ACESTEP_LM_BACKEND` in `.env`.

You need NVIDIA's driver. Whether `uv sync` works with your driver is one of the things nobody has tried.

## With a hosted music engine

A company makes the songs, with your own key, and charges you for each one ([what is sent where](PROVIDERS.md#hosted-music-engines-experimental)). You do not need the engine on this computer. You do need `ffmpeg`: Wavesmith checks each song with it, and without it no song is sent. `--demo` does not install it.

```bash
sudo apt-get update && sudo apt-get install -y ffmpeg
cd ~/Wavesmith && ./scripts/install.sh --demo
sed -i '/^MOCK_ENGINE=1$/d' .env
```

Then open a new terminal window, type `wavesmith start`, and choose the engine and paste your key in **Settings → Engine → Music engine**. If Wavesmith was running, type `wavesmith stop` first. `wavesmith update` updates this copy later. Do not run the installer again without `--demo`, unless you want the engine: it asks first.

`--demo` leaves these out, so this does not work:

| Not installed | What does not work |
|---|---|
| The engine and its models | **Regenerate a section**, **Make it longer**, **Enhance** |
| `demucs` | **Split into parts** |
| `basic-pitch` | **Make a notes file** |
| The lyric aligner (`.venv-align`) | **Time the lyrics** |

Only the full installer installs them, together with the engine.

## What Settings shows

Before the engine is installed, **Settings → Engine → This computer** estimates from the first card that `nvidia-smi` lists. **This was never run on a real card**: only the reading of its output is tested, with sample text. Once the engine is installed, its own check is used instead, which was only run on a Mac.

## GPU in Docker

No docker-compose is provided in this repository. Upstream may ship Docker assets, and `nvidia-container-toolkit` is typically required to give a container the card.

## Run the test

```bash
bash scripts/test-linux-install.sh
```

It needs Docker and a network. It mounts this folder read-only and removes its container.

## When it works

Please open a pull request with measured times and exact versions, and record differences of the engine in [DECISIONS.md](DECISIONS.md). Marketing numbers are not accepted in the README.
