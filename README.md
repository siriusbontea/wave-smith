# Wavesmith

**Local-first AI music studio** — describe a song, get full tracks with vocals, build a library, pull stems. Inspired by Suno-style workflows, but it runs on your machine: no accounts, no cloud API, no telemetry, unless you turn on an optional service with your own account.

![Describe a song, with lyrics ready to forge](docs/screenshots/create-dark.png)

Screenshots in this README are from demo mode. Playback is the bundled sample clip, not a generated track.

| | |
|---|---|
| **Verified platform** | macOS on Apple Silicon (M-series, 32 GB RAM tested) |
| **License** | GNU GPL v3.0 ([LICENSE](LICENSE)) |
| **Music engine** | [ACE-Step 1.5](https://github.com/ace-step/ACE-Step-1.5) (separate upstream project, MIT), pinned v0.1.8 |
| **Linux** | The installer, the app and the `wavesmith` command, tested in demo mode in an Ubuntu 24.04 container. The music engine and NVIDIA cards are [not tested](docs/LINUX_CUDA.md) |

---

## What you get

- **Create** — a single “describe your song” composer: prompt, lyrics, language, style, instrumental toggle, 6 presets, Simple/Advanced controls, 1–4 variations; **multilingual lyrics** (50+ engine languages, auto prompt/lyrics splitting)
- **Edit** — open a song and regenerate one section, or extend past the end. The original take stays in the library
- **Library** — grid/list, procedural cover art, favorites, search, playback, export/import (JSON metadata)
- **Playback** — one global player + waveform; seeking works (HTTP Range support)
- **Stems** — Demucs separation → vocals / drums / bass / other + ZIP download
- **MIDI** — approximate audio→MIDI transcription (Basic Pitch) from full mix or individual stems
- **Settings** — engine health, storage stats, light or dark, eight looks with adjustable colors, local-only, optional Grok, or another lyrics service with your own key, unrestricted lyrics, an optional hosted music engine (experimental), optional test generation

Optional **Generate Lyrics**, **Improve description** (Create) and **Suggest titles** (a song's page) use a local [Ollama](https://ollama.com) model. If Ollama is not installed, those buttons hide and everything else still works. What you enter on Create is kept in that browser. **Start over** clears it, and you can undo that until you forge again.

---

## Screenshots

**Library.** Takes in a grid, dark and light.

![Library grid, dark](docs/screenshots/library-dark.png)

![Library grid, light](docs/screenshots/library-light.png)

**Song.** Waveform, cover, and the player.

![Song page, dark](docs/screenshots/song-dark.png)

![Song page, light](docs/screenshots/song-light.png)

**Sections.** A verse timeline with estimated word chips.

![Section timeline with word chips](docs/screenshots/sections-dark.png)

**Make it longer.** Add 15 or 30 seconds onto the end.

![Make it longer panel](docs/screenshots/extend-dark.png)

**Parts and a notes file.** Vocals, drums, bass, other, and a downloadable notes file.

![Parts of the song and a notes file](docs/screenshots/stems-dark.png)

**Settings.** Who writes the words, with Grok hybrid selected and no key stored.

![Settings, Grok hybrid](docs/screenshots/settings-dark.png)

**Narrow screens** (390 px wide). These show the layout in a small window, not a paired phone. Pairing is in **Use it from your phone** below.

<table>
  <tr>
    <td><img src="docs/screenshots/create-phone.png" width="280" alt="Create on a phone"></td>
    <td><img src="docs/screenshots/song-phone.png" width="280" alt="Song page on a phone"></td>
  </tr>
  <tr>
    <td>Create</td>
    <td>Song</td>
  </tr>
</table>

---

## Requirements

### Hardware (recommended)

- **Apple Silicon Mac** (M1/M2/M3 class)
- **32 GB RAM.** With its models loaded the music engine takes 23 GB, and 36 to 37 GB for some seconds while it turns a song into sound (measured on one Mac). macOS moves what does not fit to the startup disk. Nobody has tried 16 GB: the loaded engine alone is larger than that
- **40 to 45 GB free on the startup disk while you make songs**, wherever Wavesmith is installed. On a 32 GB Mac with other programs open, one 30-second song took free space from 43 to 13 GB. Another had gone from 39 to 10 GB when we stopped it, before it was finished. Most of it came back within a minute of `wavesmith stop`. On a Mac with less than 37 GB of memory Wavesmith warns you, and you can go on anyway: before the first song after a start when less than 40 GB are free, before later songs, with the models loaded, only when less than 20 GB are free, and beside **Make it longer** below 45 GB. On Linux it cannot tell, because swap has a fixed size there, so it says nothing
- **~25 GB free disk** after clone:
  - ~15 GB of models (one-time download in two parts: 10 GB to make songs, then 5 GB to make them longer)
  - ~1.4 GB Python venv (engine)
  - ~1 GB Node dependencies
  - Generated audio grows under `./data/`

### Software (setup installs or checks these)

| Tool | Purpose |
|------|---------|
| [Homebrew](https://brew.sh) | Package manager on macOS |
| **Node.js** 22.13+ (26 verified) | Next.js app |
| **pnpm** | Node dependencies |
| **uv** | Python tooling for engine + Demucs |
| **ffmpeg** | MP3 encoding, media tooling |
| **Python 3.12** | Used by uv for Demucs install |
| **git** | Clone engine + this repo |

---

## What's in the repo vs what setup downloads

**Included in git:**

- Wavesmith app (Next.js 16, React 19, SQLite library)
- Scripts, tests, docs, `public/demo-clip.mp3` (mock/demo audio)
- `.env.example` — copy to `.env` on first setup

**Not in git** (created by the installer on your machine):

| Path | Size (approx.) | What it is |
|------|----------------|------------|
| `engine/ACE-Step-1.5/` | ~1.4 GB venv + ~15 GB weights | Pinned ACE-Step clone + models |
| `data/` | grows with use | SQLite DB + generated WAV/MP3/stems |
| `node_modules/` | ~hundreds of MB | App dependencies |
| `.env` | tiny | Your local config (never commit) |

---

## Quickstart

On Linux, see [Linux](#linux) below. On a Mac, one line installs Homebrew if you need it, then Node 22 or newer, pnpm, uv, ffmpeg, Python 3.12, and git. It clones Wavesmith to `~/Wavesmith`, downloads the music models, and adds the `wavesmith` command.

**If Homebrew is not on your Mac**, the installer says so and asks for the password you log in with, because Homebrew makes a folder outside your home folder. macOS asks for it in the Terminal window. Wavesmith does not see it. Your account must be an administrator. Without a password question, for example when no Terminal window belongs to the installer, it stops and names the line that installs Homebrew. This part was tested with stand-ins for Homebrew and `sudo` only, not on a Mac without Homebrew.

```bash
curl -fsSL --proto '=https' --tlsv1.2 https://raw.githubusercontent.com/siriusbontea/wave-smith/a6e2718e3ca15ad1bec117efe1d38a95f793c9b1/scripts/install.sh | bash
```

When it says that Wavesmith is installed, **open a new Terminal window**. The `wavesmith` command is not known in the old one. There, type:

```bash
wavesmith start
```

`wavesmith start` builds the app if it has not been built, starts the music engine and the page, and opens **http://127.0.0.1:3000** when the page answers. Nothing listens on the whole network. The installation takes a while because the models are about 15 GB. They arrive in two parts: 10 GB to make songs, then 5 GB to make them longer. The engine's own programs add 1.4 GB. The browser shows the progress of each part, with a percent and a time estimate once the download has a speed.

Then:

1. Type a prompt, or pick a preset.
2. Click **Forge**.
3. Open **Library** and play the song.

**Guide**, in the navigation, explains every screen with pictures. It is part of the app and needs no network.

| Command | What it does |
|---------|----------------|
| `wavesmith start` | Start the engine and the app, then open the browser. If the files are newer than the build, it builds first. If an older Wavesmith is still running after an update, it is restarted. If it is making a song, it is left running, and the command says so |
| `wavesmith stop` | Stop them. While Wavesmith is starting, it waits and stops it then. During an update it changes nothing |
| `wavesmith status` | Say whether they are running |
| `wavesmith open` | Open http://127.0.0.1:3000 |
| `wavesmith update` | Get the newest version, and start again if Wavesmith was running. Songs and `.env` stay. If nothing is newer, or while a song, a setup or a model download is under way, nothing is changed, and it says so. An update that did not finish is finished. If a step does not work, the version from before is put back and started again. On a Mac, the menu bar app is built again too |
| `wavesmith update --check` | Only say whether there is a newer version. It changes nothing |
| `wavesmith doctor` | Check this computer and print a fix for each problem |
| `wavesmith logs` | Show the recent log |
| `wavesmith uninstall` | Remove the app. It asks before deleting songs or models, with the size of each, and waits for your answer. See below for what stays |

The installer is safe to run again, and it keeps your songs. It says what it is doing at each step. Run it from the folder Wavesmith is in:

```bash
cd ~/Wavesmith && ./scripts/install.sh
```

If Wavesmith is running, the installer stops it before it changes the files that are in use, and starts it again at the end. While a song is being made it leaves Wavesmith running, and says so.

It works on the folder it is in, also when that folder came from a ZIP file; it can then not update it, and says so. If `WAVESMITH_HOME` is set, it works on that folder instead.

**What `wavesmith uninstall` removes and what stays.** It removes the command, the menu bar app, the login item and the log, and your songs and the music engine only if you say yes to each. While it deletes those, it says so. At the end it lists what it removed, what stays, and one line to type that removes the Wavesmith folder, with your settings in `.env`, and the tools `demucs` and `basic-pitch`. Until you type it, they stay. It deletes your songs too if you kept them, and says so. Homebrew and its programs stay in any case, and so does what pnpm, uv and the audio tools downloaded, because other projects may use it. Those download folders are named, with their size.

### Updating

Open **Settings → Updates** and press **Check for updates**. If there is a newer version, press **Update and restart**, then **Update now**. Wavesmith stops for a few minutes and comes back by itself, and the page says how it went. Songs and settings stay. If something does not work, the version from before is put back and started again.

**Check for Updates…** in the menu bar and `wavesmith update` in a terminal do the same, also when Wavesmith is stopped.

Wavesmith asks the address it was installed from, github.com in the usual case, and only when you ask. **Check for a newer version once a day** in the same place is off until you turn it on. It asks at most once in 24 hours, or again after 6 hours when it got no answer, puts a dot on **Settings** when there is a newer version, and installs nothing by itself.

An update waits while a song is being made, the engine is being set up or a model is being downloaded, however it is started. The button says so beside it. If an update was broken off, for example by a power cut, start Wavesmith: it finishes the update first, or puts the version from before back. It is also off when Wavesmith was not started with `wavesmith start`. A paired phone can't see or start updates; it only says that Wavesmith is being updated.

### Linux

Wavesmith has not made a song on Linux yet: the music engine was never run there. The installer says so too, and in a terminal it asks before it downloads the engine. What you can use is **demo mode**, which shows every screen and plays the same short sample for every song, or a [hosted music engine](docs/LINUX_CUDA.md#with-a-hosted-music-engine) with your own key. On Ubuntu:

```bash
sudo apt-get update && sudo apt-get install -y curl ca-certificates git
git clone https://github.com/siriusbontea/wave-smith.git ~/Wavesmith
cd ~/Wavesmith && ./scripts/install.sh --demo
```

Open a new terminal window and type `wavesmith start`. The commands in the table above work, except launch at login; the menu bar app is only for a Mac.

These lines were tested in a new Ubuntu 24.04 container on an ARM processor. The installer brings its own Node, pnpm and, for the engine, uv. It needs no administrator rights once those packages are there. Other systems, what is checked, and how to try the engine: [docs/LINUX_CUDA.md](docs/LINUX_CUDA.md). On Linux, use these lines and not the Mac line in Quickstart: they install demo mode, which is what was tested.

### Menu bar

The installer also puts **Wavesmith.app** in `~/Applications`. Double-click it. A music-note icon appears in the menu bar: **Start**, **Stop**, **Open Wavesmith**, **Status**, **Check for Updates…**, **Launch at Login**, and **Quit**. Quit closes the icon. It does not stop the music. Launch at Login is off until you turn it on. Turning it on starts Wavesmith immediately, and again each time you log in. It uses a login item for your user only, and that item does not contain passwords or API keys.

The app is not signed. The first time, macOS may say it cannot be opened. **Right-click Wavesmith in Applications, choose Open, then Open.** You do that once.

### If you are developing

```bash
git clone https://github.com/siriusbontea/wave-smith.git ~/Wavesmith
cd ~/Wavesmith
./scripts/setup.sh
./scripts/dev.sh
```

`./scripts/dev.sh` is the hot-reload server. `wavesmith start` is the production server. Both bind **127.0.0.1** only.

| Process | URL |
|---------|-----|
| Wavesmith | **http://127.0.0.1:3000** |
| ACE-Step engine | http://127.0.0.1:8001 |

The page is on port **3000**. Port 8001 is the engine, not the page. The first warm-up after boot is about **45 seconds** once the models are on disk.

### Use it from your phone

The computer still makes the music. Tailscale is how a phone opens Wavesmith. It is off until you turn it on.

1. Install Tailscale on the Mac and on the iPhone, and sign in to the same account.
2. On the Mac, open **Settings** and choose **Turn on** under **Use from a phone**.
3. On the iPhone, scan the code, then tap **Pair**.
4. In Safari: Share → **Add to Home Screen**.
5. **Turn off** closes the door and forgets every paired phone. **Remove** forgets one phone and leaves the door open.

The code lasts 10 minutes. The header shows **Phone on** only while the door is actually open. If Tailscale is not signed in, Settings says so and nothing listens. If the phone sleeps, the queue keeps going on the computer.

Home Wi-Fi is an extra switch in Settings. It is plain HTTP, and it does not come back after a restart. Open the address Settings shows. Do not use Tailscale Serve or Funnel, and do not forward the page. Steps and the exact rules are in [docs/PHONE.md](docs/PHONE.md).

![Settings when Tailscale is not running: the phone door stays closed](docs/screenshots/phone-pair-mac.png)

<table>
  <tr>
    <td><img src="docs/screenshots/phone-pair.png" width="280" alt="Pairing page on a phone"></td>
    <td><img src="docs/screenshots/phone-create.png" width="280" alt="Create on a paired phone"></td>
  </tr>
  <tr>
    <td>Before pairing</td>
    <td>After pairing</td>
  </tr>
</table>

### Appearance

Open **Settings** and scroll to **Appearance**.

- **Light or dark**, or follow the system.
- **Look.** Wavesmith is the standard one. Classic, Studio Violet, Neon Tape, Warm Analog, Paper Zine, Aurora Glass, and Mainstage change the type, shapes, covers, and backdrop too.
- **Colors.** Change the accent and the background of the look you use. If a color would make words hard to read, Wavesmith uses the nearest shade that works and tells you. **Use the look's own colors** puts them back.

The look is saved in the browser, so a paired phone has its own. The pairing page always looks the same. Every font comes with the app. None is fetched from a font service.

### Languages & lyrics

ACE-Step supports **50+ vocal languages** (one language code per forge). Wavesmith helps get lyrics to the engine correctly:

| Workflow | What happens |
|----------|----------------|
| **Lyrics box left empty** | Engine LM writes lyrics from your description (English by default unless the prompt strongly implies another language). |
| **Words in the Lyrics box** (on Create, above the Simple and Advanced tabs) | Your lyrics pass through **verbatim** — best for custom text, explicit content, or a chosen language. |
| **Lyrics embedded in the prompt** | If you paste `Verse 1:` / `[chorus]` / `Bridge:` blocks in the prompt with an empty Lyrics box, Wavesmith **splits** style from sung text automatically (no Simple Mode rewrite). |
| **Mixed languages** (e.g. English + Russian) | Detected as mixed → engine `unknown` + LM language override disabled. Quality is **best-effort** — true per-section code-switching is not supported by ACE-Step. |
| **API** | `POST /api/generate` accepts optional `vocalLanguage` (`en`, `ru`, `ja`, … or aliases like `Russian`). |

For a fully Russian (or Spanish, Japanese, etc.) vocal, set **Language** on the Create page and put the lyrics in the lyrics box. Auto detects a single script from the lyrics and locks it so the engine planner does not swap the language. Mixed languages stay `unknown`.

Optional **Generate Lyrics** (Ollama) honors a `language` field on `/api/lyrics` for drafting multilingual text before you forge.

**Measured on M2 Max / 32 GB / macOS** (see `docs/ENGINE_NOTES.md`):

- ~22 s per 30 s song when forging 2 variations (batch). That is the engine's own time for each take. The wait for both was about 73 s (June 2026)
- On 2026-12-24, with other programs open, the wait for two 30 s takes was 86 and 92 s when the Mac was quieter, and 98 to 204 s when it was short of memory. The first song after a start also loads the models, which took 3 to 5 minutes from a slow external disk
- Stem separation (Demucs, CPU): a few minutes per song
- MIDI transcription (Basic Pitch, CPU): ~10s for short clips; scales with song length

---

## What your computer can run

**Settings → Engine → This computer** shows the chip, the memory, and how much of it the music engine can use. Once the engine is installed it checks the computer itself; before that you see an estimate, and it is labelled as one.

It also suggests a **planning model**. That is the part of the music engine that reads your description before any sound is made.

| Planning model | Download | Memory (engine's figure) | |
|---|---|---|---|
| Small (0.6B) | 1.4 GB | about 3 GB | The fastest |
| Standard (1.7B) | 3.8 GB | about 8 GB | Comes with setup |
| Large (4B) | 8.4 GB | about 12 GB | Knows the most, and is the slowest. No song finished with it yet, see below |

- **Download** gets Small or Large and shows progress. You can cancel. What has arrived stays on the disk, and **Remove files** deletes it; both ask first. A download is refused when the disk has too little room, while setup is running, and when the engine says the computer has too little memory for the model.
- **Use** selects any model that is on the computer. If it is larger than the engine suggests, Settings warns you but does not stop you. It takes over the next time the engine loads its models: after you stop and start Wavesmith, or when you make a song longer.
- If the files of the selected model are damaged, another one is used, and Settings and the song's job say so. If Standard is missing altogether, no song is started: the engine would download several GB without showing it. Settings and the job show the line to type in Terminal. It runs the installer again (`scripts/install.sh`), which downloads what is missing and updates a copy without local changes. If Wavesmith is running, the installer stops it and starts it again.
- Sizes come from the installed files and from Hugging Face, the memory figures from the engine's source. Whether a model was tried with Wavesmith is said next to it in Settings.
- The figures are for the planning model alone. The whole engine with Standard takes 23 GB at rest and 36 to 37 GB at its peak, measured on one Mac. With Large, on a 32 GB Mac with other programs open, the models loaded, but the song was stopped while its sound was being written, because the startup disk was running out of room for memory. The engine still suggests Large for such a Mac. Wavesmith suggests only a model it has finished a song with, and that is Standard.
- Demo mode only shows the chip and the memory, with an estimate.

Where the numbers come from: [`docs/ENGINE_NOTES.md`](docs/ENGINE_NOTES.md), section 2a.

---

## Optional: AI lyric writing (Ollama)

The built-in engine planner can write lyrics when you leave the Lyrics box empty. For lyrics that you can read and change before you press Forge:

```bash
brew install ollama
ollama serve          # or launch the Ollama app
ollama pull dolphin3:8b   # ~5 GB; or use a model you already have
```

If Ollama is running, **Settings → Lyrics LLM** lists its models, and offers four to download. On a computer with much memory it says which is the largest that fits beside the music engine by its size (a rule of thumb, from the engine's memory measured on one Mac). We did not try the four, so it suggests none. What we tried: in one run Granite 3.3 (8B) wrote lyrics on a Mac with 32 GB, with the music engine running but its models not loaded yet. The computer may be slow while a model writes. What you choose there is used first. Without a choice, `.env` decides:

```bash
LYRICS_MODEL=dolphin3:8b
```

Wavesmith applies **no content filtering** to user-supplied lyrics — same as any local DAW.

---

## Optional: Grok hybrid (lyrics and a song plan only)

Grok helps with words only and does not change where the song is made. Grok is off unless you turn it on.

1. Settings → Connection → **Grok hybrid**
2. Provide a key in one of these ways (never commit it):
   - `XAI_API_KEY` in `.env` (gitignored), or
   - paste it into Settings, which writes `data/xai-api-key` (mode `0600`, under the gitignored data directory)
3. Optional: `XAI_MODEL` (default `grok-4`) and `XAI_API_BASE` (default `https://api.x.ai/v1`)

**Write with Grok** asks xAI’s OpenAI-compatible chat endpoint for lyrics in the language you picked, plus a suggested structure, tempo, key, and style tags. **Improve description** and **Suggest titles** ask it too: the first sends your description, the second that song's description and lyrics. Forge still uses the music engine selected in Settings.

If you are offline, the key is missing, the API errors, or Grok refuses, Wavesmith says so in plain language and uses the local lyrics writer when Ollama is running. Otherwise you write the lyrics yourself.

**Local only** (the default) never calls xAI, even if a key is present.

**Unrestricted lyrics** (Settings → Lyrics) keeps Grok out of the path on purpose: a hosted model may refuse. The local engine and the local lyrics writer still receive your text unchanged. It does not change the music engine: a hosted one, if you selected it, still gets your lyrics. Wavesmith does not add its own content filter.

### Grok subscription (via Grok Build)

Settings → Connection → **Grok subscription (via Grok Build)** uses the Grok Build CLI you already signed in with `grok login`. It draws on the same weekly usage pool as Grok and Grok Build. It does not use `XAI_API_KEY`, and Wavesmith never reads `~/.grok/auth.json`.

Prompts are sent to xAI. If the CLI is missing or signed out, Wavesmith says so and uses the local lyrics writer when Ollama is running. It does not silently switch to the API-key hybrid. Setup, limits, and troubleshooting: [docs/GROK-SUBSCRIPTION.md](docs/GROK-SUBSCRIPTION.md).

### Another service (your own key)

Settings → Connection → **Another service (your own key)** writes lyrics with **OpenAI**, **Google Gemini**, **OpenRouter**, or a **custom address** that speaks the OpenAI chat format, such as a model server on this computer. Choose a service, check the model name, paste your key, and Create shows **Write with OpenAI** (or whichever you chose). You pay that company directly.

Your description, style, language and the Explicit choice are sent to that service. **Suggest titles** also sends that song's lyrics. It applies its own content rules and may refuse; Wavesmith adds no filter of its own. If it refuses or fails, Wavesmith says so and uses the local lyrics writer when Ollama is running. It never tries a second paid service. **Unrestricted lyrics** keeps these services off too.

These presets were not run against a live account. Their addresses and model names were checked on the providers' own pages on 2026-12-24. What is sent where, where keys are kept, and which addresses are allowed: [docs/PROVIDERS.md](docs/PROVIDERS.md).

---

## Optional: a hosted music engine (experimental)

Songs are made on this computer. If you already pay for **ElevenLabs Music** or **Google Lyria**, Settings → Engine → **Music engine** can send new songs there instead, with your own key. Both are **experimental: written from the published API documents on 2026-12-24 and not run against a live account.** Your description and lyrics are sent to that company, its own content rules apply, and it charges you for each variation. Section edits, Extend and Enhance need **This computer**; stems, MIDI and lyric timing work either way. Songs that finished are kept if a later one fails, and **Stop** in the queue ends the rest. Nothing is sent unless you select one, and a failure never moves on to another service. Details: [docs/PROVIDERS.md](docs/PROVIDERS.md#hosted-music-engines-experimental).

---

## Editing a song

Open a song from the library.

- **Regenerate a section** — rewrites that time range with the lyrics in the editor and keeps the audio outside it. This is ACE-Step turbo `repaint` (`chunk_mask_mode=explicit`). A new song is saved; the original remains.
- **Extend** — continues the song with the base model’s `complete` task. Pick +15s or +30s and optional new section lyrics. Turbo leaves memory once base is loaded, and is loaded again afterwards. Extend is slower than a new song: base has to load first, and uses 50 steps and classifier-free guidance. On a 32 GB Mac with a slow external disk, 15 more seconds took 7 minutes right after a start, and 25 GB of the startup disk for a while. Another try began with 41 GB free and was stopped because the disk was filling up.
- **Time the lyrics** — places each sung line and word on the timeline so Regenerate cuts there. It uses a local Whisper aligner (`stable-ts`) on the vocal stem when you have one, otherwise the full mix. If the aligner is not installed, or the timings no longer match the text, cuts fall back to lyric-tag estimates. Lines it heard keep their times. Lines it did not hear get a guess between the lines around them, and are marked **estimated**. When it hears fewer than half of the lines, the job says so and the times stay as they were.

The installer downloads `acestep-v15-base` (the second part of the models, 5 GB, next to turbo) and creates `.venv-align`. If the base weights are missing, Extend explains how to finish setup and does not start the job. New songs still use turbo.

**If extend does not actually get longer, the job fails** and nothing new is saved. The pinned engine sizes `complete` to the file you upload, so Wavesmith appends the requested silence and asks the base model to complete that tail. A result that is not longer is discarded.

**Not in this pass:** swapping new vocals over an untouched instrumental. Repaint rewrites the whole time range (melody and accompaniment), not the vocal stem alone. ACE-Step’s own lyric timestamps need generation latents that the REST API does not return, so timings come from the local aligner instead.

Demo mode (`MOCK_ENGINE=1`) plays one short sample for every song. The length on screen is that file, not the length you picked. Section edits and Extend do not save a new song, and they say so. Stems are copies of the sample, kept as MP3. The notes file is a bundled sample, labeled as such. Word times are estimates.

---

## Demo mode (no engine, no GPU)

Tour the UI without installing ACE-Step or downloading weights:

```bash
# In .env:
MOCK_ENGINE=1

pnpm install   # if you skipped full setup
pnpm dev --hostname 127.0.0.1 --port 3000
```

Forge completes instantly using the bundled `public/demo-clip.mp3` (about 10 seconds). The library shows that length. A header badge says it is demo mode.

---

### Pictures in the Guide

The pictures in `public/guide/` are taken from the running app in demo mode. After a screen has changed, take them again:

```bash
wavesmith stop                          # if Wavesmith runs from this folder
pnpm exec playwright install chromium   # once
pnpm build
pnpm guide:shots                        # the Guide's
pnpm guide:shots --readme               # the README's, in docs/screenshots
```

Stop Wavesmith first, because the demo build replaces the one it is running from. Build normally again afterwards, as in the last line.

The script starts its own copy on port 3190 with a temporary library. It does not touch your songs. The songs, the computer, and the phone's address in the pictures are made up.

---

## Production run

```bash
wavesmith start
```

Same URLs: the app on **127.0.0.1:3000**, the engine on **127.0.0.1:8001**. `wavesmith update` asks the git address that Wavesmith was installed from. Then it stops the app, pulls, installs, migrates, rebuilds and starts it again, without deleting `data/` or `.env`. While a song, a setup or a model download is under way it changes nothing. How the last update went is in `wavesmith logs`. [Updating](#updating) says when Wavesmith asks for a newer version. `./scripts/start.sh` is the same production bind if you are already in the checkout.

---

## Troubleshooting

### `Request failed (404)` when clicking Forge

The app is not running, or the browser is on the wrong port. Run `wavesmith start` and use **http://127.0.0.1:3000**. `wavesmith doctor` names the fix when a check fails.

### Banner says "The music engine is not running"

Run `wavesmith stop`, then `wavesmith start`. `wavesmith logs` shows what they printed.

### Banner says "The music engine is starting"

Nothing is wrong. The engine opens its port only after its own packages are loaded. On a slow external disk, later starts took 8 to 59 seconds. The first one after an installation can take longer. You can already press **Forge**: the song waits for the engine.

### Banner says "The music engine loads its models when you make the first song"

This is normal after a start, and waiting does not clear it. Press **Forge**: the models load then, about 45 seconds once they are on disk. Until they are loaded, Settings shows **Starting** and **Enhance** is off. From a slow external disk, with other programs open, loading took 3 to 5 minutes. While the models load, **Stop** ends the song. Once the engine has begun the song, it cannot be stopped. After a stop the engine goes on loading, and the next song waits for that: about 10 minutes after a stopped **Make it longer**, on a Mac with a slow disk. `wavesmith stop`, then `wavesmith start` ends it sooner.

### The Mac gets slow, or the disk fills up, while a song is made

The music engine needs more than a 32 GB Mac's memory for a moment in each song, so macOS writes the rest to the startup disk. The first song after a start and **Make it longer** need the most. Close large programs first and have 40 GB free there before the first song, and 45 GB before **Make it longer**. `wavesmith stop` gives the memory and the disk space back. Leave the planning model on **Standard**: with **Large** a 32 GB Mac with other programs open did not finish a song.

### Banner says "The music engine is busy or not answering"

If it stays, run `wavesmith stop`, then `wavesmith start`. A song that was being made has to be forged again.

### `wavesmith start` says that a setup page is still open

An installation that did not finish leaves its page open on port 3000. `wavesmith stop` closes it. Then start Wavesmith, or run the installer again.

### Model download stalls

See the direct-download fallback note in `docs/DECISIONS.md`. After fixing the network or freeing disk space, run the installer again: `cd ~/Wavesmith && ./scripts/install.sh`.

### Stems button fails

Ensure Demucs installed: `demucs --help`. Run the installer again, or:

```bash
uv tool install --python 3.12 --with "torchaudio<2.9" --with soundfile demucs==4.0.1
```

### MIDI transcription fails

Ensure Basic Pitch is installed: `basic-pitch --help` (first run loads ONNX — can take ~30s). Run the installer again, or:

```bash
uv tool install --python 3.12 --with "setuptools<81" --with onnxruntime --with "scipy==1.11.4" "basic-pitch[onnx]"
```

Transcription is **approximate** — monophonic parts work best. Try a **stem** (bass, vocals) instead of the full mix for cleaner results. Runs on CPU only; does not need the ACE-Step engine.

### `pnpm test` / CI

Tests use the mock engine — no GPU or ACE-Step required:

```bash
MOCK_ENGINE=1 pnpm test
MOCK_ENGINE=1 pnpm test:e2e
```

### Smoke test

It makes one short song through the app's own API, and reads part of its sound file.

```bash
./scripts/smoke.sh --demo                         # demo mode, with a temporary library
./scripts/smoke.sh --app http://127.0.0.1:3000    # an app that is running already
./scripts/smoke.sh                                # the real engine, running and with its models
```

The first two were run in demo mode on 2026-12-24 and passed. That proves the app and its API, not the music engine. The last one has not been run since the app began to refuse requests that do not come from its own page.

All the checks, in order: [docs/MAINTAINING.md](docs/MAINTAINING.md#run-the-checks).

---

## Scripts reference

| Script | When to use |
|--------|-------------|
| `scripts/install.sh` | First install on a Mac or on Linux, or a safe re-run. `--demo` installs the app without the music engine |
| `wavesmith` | Start, stop, update, doctor, logs |
| `scripts/setup.sh` | One step of the installer: the engine, the models and the audio tools. For development |
| `scripts/dev.sh` | Daily development (engine + hot-reload app) |
| `scripts/start.sh` | Production-style local run without the `wavesmith` command |
| `scripts/smoke.sh` | One song from end to end, with the real engine or in demo mode (`--demo`) |
| `scripts/test-linux-install.sh` | Test the installer on a bare Ubuntu, in a Docker container |
| `scripts/guide-shots.mjs` | Take the Guide's pictures again (`pnpm guide:shots`), or the README's (`pnpm guide:shots --readme`) |

---

## Configuration

All variables are documented in [`.env.example`](.env.example). Common ones:

| Variable | Default | Notes |
|----------|---------|-------|
| `PORT` | `3000` | App URL port |
| `ENGINE_URL` | `http://127.0.0.1:8001` | ACE-Step REST API |
| `DATA_DIR` | `./data` | Library DB + audio (see layout below). A custom `DATA_DIR`, `ENGINE_DIR`, or `WAVESMITH_STATE_DIR` is deleted only when its name includes Wavesmith. Uninstall will not delete Documents, Desktop, Music, Library, .ssh, or the other standard home folders. |
| `MOCK_ENGINE` | `0` | Set `1` for demo mode |
| `LYRICS_MODEL` | `dolphin3:8b` | Ollama tag for Generate Lyrics, unless one is chosen in Settings |
| `XAI_API_KEY` | unset | Optional. Grok hybrid only. Prefer this or the Settings key file — never commit it |
| `XAI_MODEL` | `grok-4` | xAI chat model for lyric planning |
| `XAI_API_BASE` | `https://api.x.ai/v1` | OpenAI-compatible chat base URL |
| `ELEVENLABS_API_KEY` | unset | Optional. Used only when ElevenLabs Music is the music engine. Google Lyria uses `GEMINI_API_KEY` |
| `OPENAI_API_KEY`, `GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `LYRICS_API_KEY` | unset | Optional. Used only when that service is chosen in Settings (`LYRICS_API_KEY` is for the custom address) |

### Where files live (`DATA_DIR`, default `./data`)

| Path | Contents |
|------|----------|
| `data/wavesmith.db` | Library metadata (songs, jobs, stems, MIDI tracks) |
| `data/audio/<song-id>/take.wav` | Master audio (+ cached `take.mp3`) |
| `data/audio/<song-id>/stems/` | Demucs stems (`vocals`, `drums`, `bass`, `other`) |
| `data/audio/<song-id>/midi/` | Basic Pitch MIDI exports (`master`, stem names) |
| `data/xai-api-key` | Optional Grok key, if you saved one in Settings (never commit) |
| `data/openai-api-key`, `data/gemini-api-key`, `data/openrouter-api-key`, `data/custom-service-api-key` | The same, for the other lyrics services |
| `data/elevenlabs-api-key` | The same, for ElevenLabs Music |

**Settings → Storage** shows your data and audio directory paths on disk.

---

## Architecture (short)

```
Browser  →  Wavesmith (Next.js @ :3000)  →  ACE-Step REST API (@ :8001)
                ├── SQLite (library, jobs)
                ├── ./data/audio
                ├── Demucs CLI (stems)
                ├── Ollama (optional local lyrics)
                ├── xAI Grok (optional; lyrics + plan only, off by default)
                ├── another lyrics service (optional, your own key, off by default)
                └── ElevenLabs Music or Google Lyria instead of ACE-Step (optional, experimental, off by default)
```

- One in-process job queue (concurrency 1 toward the engine)
- `EngineClient` + `MockEngineClient` seam — tests never need a GPU
- Audio served with HTTP **Range** support (seeking depends on it)

Deep dives: [`AGENTS.md`](AGENTS.md), [`docs/ENGINE_NOTES.md`](docs/ENGINE_NOTES.md), [`docs/DECISIONS.md`](docs/DECISIONS.md).

---

## Development

```bash
pnpm typecheck
pnpm lint
MOCK_ENGINE=1 pnpm test
MOCK_ENGINE=1 pnpm test:e2e
```

Milestone build spec (historical): [`wavesmith-claude-code-spec.md`](wavesmith-claude-code-spec.md).

---

## Responsible use

Wavesmith wraps open-source models for **local, personal** music creation. You are responsible for how you use generated audio — respect copyright, likeness rights, and platform policies. [ACE-Step](https://github.com/ace-step/ACE-Step-1.5) includes its own responsible-use guidance upstream.

If you distribute modified versions of Wavesmith, the GPL v3 requires you to provide corresponding source and preserve license notices.

---

## Roadmap

Still open: vocal-only swap, engine-native stems, LoRA UI, voice-to-prompt, SSE job updates, Tauri desktop wrap — see spec §14 in `wavesmith-claude-code-spec.md`. Extend uses base `complete` (with a silence-tail upload, because v0.1.8 does not pad that task). Lyric timings are local forced alignment, not ACE-Step LRC.

---

## License

**Wavesmith** is free software licensed under the [GNU General Public License v3.0](LICENSE) (or later, at your option).

Copyright © 2026 Sirius T.Bontea.

**Author:** Sirius T.Bontea

For git commits in this repo, use the author identity documented in `AGENTS.md`. Do not add AI co-author trailers.

### Third-party components

- **[ACE-Step 1.5](https://github.com/ace-step/ACE-Step-1.5)** — music engine (MIT; cloned at setup, not vendored in git). Wavesmith communicates with it as a separate process.
- **Fonts** — installed as [Fontsource](https://fontsource.org) packages, each under the SIL Open Font License 1.1.
- Other dependencies — see `package.json` and `pnpm-lock.yaml`; each package retains its own license.
