# Wavesmith

**A music studio that runs on your own computer.** Describe a song, get full tracks with vocals, keep them in a library, split them into stems, export MIDI. No account, nothing uploaded, no telemetry — and it keeps working with the internet off.

![The Create page](public/guide/create.png)

| | |
|---|---|
| **Runs on** | macOS on Apple Silicon (verified, 32 GB tested). Linux: the app and installer are verified; the music engine on NVIDIA hardware is [not tested](docs/LINUX_CUDA.md) |
| **License** | GNU GPL v3.0 or later ([LICENSE](LICENSE)) |
| **Music engine** | [ACE-Step 1.5](https://github.com/ACE-Music/ACE-Step-1.5) (separate upstream project, MIT), pinned v0.1.8 |
| **Outside services** | None needed. Optional, off by default, your own account: [docs/PROVIDERS.md](docs/PROVIDERS.md) |

---

## Install

Paste this into Terminal:

```bash
curl -fsSL https://raw.githubusercontent.com/siriusbontea/wave-smith/main/install.sh | bash
```

Then start it:

```bash
wavesmith
```

On a Mac you also get **Wavesmith.app** in `~/Applications` — open it like any other app.

The installer works inside your home folder and never asks for an administrator password. It:

1. checks the computer and free disk space (about 20 GB is needed);
2. fetches the tools Wavesmith needs that you do not already have — Node (checked against its published checksum) and pnpm are kept inside the Wavesmith folder, uv goes to `~/.local/bin`;
3. downloads Wavesmith to `~/Wavesmith`;
4. installs the music engine and its models (about **10 GB** — the long part), stem separation and MIDI export, and builds the app;
5. adds the `wavesmith` command.

It is safe to run again: every step checks before it acts, so an interrupted install picks up where it stopped.

**Just want to look around?** Add `-s -- --demo` after `bash`: no engine, no big download, and a built-in sample plays in place of new music. Run `wavesmith setup` later to add the engine.

| Option | What it does |
|---|---|
| `--demo` | Tour the app with a sample song; skips the engine and audio tools |
| `--no-engine` | Skip the music engine (for demo mode or a hosted music service) |
| `--no-audio-tools` | Skip stem separation and MIDI export (about 2 GB) |
| `--dir <folder>` | Install somewhere other than `~/Wavesmith` |

`ffmpeg` (for MP3 downloads) is installed for you when Homebrew is present; otherwise the installer prints the one command for your system.

### The `wavesmith` command

| | |
|---|---|
| `wavesmith` | Start the engine and the app, and open it in your browser |
| `wavesmith update` | Get the latest version and set it up |
| `wavesmith setup` | Run setup again (add the engine after a demo install, repair a broken one) |
| `wavesmith where` | Show where Wavesmith and your songs are |

### First run

A short setup screen looks at your computer and suggests settings that suit it — which planning model the engine should use and which writing model fits your memory — and downloads them with one click. You can skip it and come back from **Settings**.

![The setup screen](public/guide/setup-computer.png)

The **Guide** tab in the app is the illustrated manual: every screen, with pictures, plus a troubleshooting section.

---

## What you get

- **Create** — describe a song in plain words, or start from a preset; Simple and Advanced modes; 1–4 takes at a time; **lyrics in 50+ languages**
- **Help with words** — write lyrics, improve a description, suggest titles (optional; see below)
- **Library** — grid or list, cover art, favourites, search, export and import
- **Playback** — one player with a waveform you can click to seek
- **Stems** — vocals, drums, bass and the rest as separate files (Demucs), with a ZIP download
- **MIDI** — approximate audio-to-MIDI (Basic Pitch) from the full song or a single stem
- **Settings** — the engine's state in plain words, the writer you chose, where your files are

---

## Words: local by default, your choice otherwise

Lyrics, description polish and title ideas come from a "lyric writer". You pick it in **Settings → Lyric writer**:

| Choice | What leaves your computer | Cost |
|---|---|---|
| **On this computer** (default) | Nothing | Free — a model in [Ollama](https://ollama.com/download); the setup screen recommends and downloads one |
| **Grok subscription** | Your description and lyrics go to xAI | Counts against your Grok plan; uses the Grok CLI you are signed in to |
| **API key** | Your description and lyrics go to the service you choose (xAI, OpenAI, Google, OpenRouter, or any compatible server) | Pay per use, your own key |
| **Off** | Nothing | — |

**Content rules.** Wavesmith adds no filter of its own, on any path. The local choices have no service rules at all. A hosted service applies its own rules and may refuse or soften a request — the app says so next to each choice and links to that service's published rules.

**Music from a hosted service** is there for people who already pay for one: ElevenLabs Music or Google Lyria, in **Settings → Music engine**. Both are marked *Experimental* — they were built from the services' documentation and have not been run against a live account. xAI has no music model, so a Grok subscription covers words, not audio.

What was verified, what was not, and the source for every address and limit: [docs/PROVIDERS.md](docs/PROVIDERS.md).

---

## Requirements

- **Apple Silicon Mac** (M1 or later). Intel Macs can run the app in demo mode or with a hosted music service, not the local engine.
- **32 GB memory** is the tested configuration. 16 GB is tight if a large writing model runs at the same time; the setup screen tells you what fits.
- **About 20 GB free disk.** Measured on macOS:

| What | Size |
|---|---|
| Music engine with its models | 11 GB |
| Stem separation (Demucs) | 0.4 GB |
| MIDI export (Basic Pitch) | 1.6 GB |
| The app's own dependencies | 0.9 GB |
| A local writing model (optional) | 4.9–20 GB, depending on the one you pick |

Your songs are extra and grow with use.

**Measured on M2 Max / 32 GB / macOS** (see `docs/ENGINE_NOTES.md`):

- about 22 s per 30 s song when making 2 takes at once
- the engine takes about 45 s to load after starting
- stem separation (Demucs, CPU): a few minutes per song
- MIDI export (Basic Pitch, CPU): about 10 s for short clips; longer with song length

---

## Languages & lyrics

ACE-Step supports **50+ vocal languages** (one language code per forge). Wavesmith helps get lyrics to the engine correctly:

| Workflow | What happens |
|----------|----------------|
| **Simple tab** (prompt only) | Engine LM writes lyrics from your description (English by default unless the prompt strongly implies another language). |
| **Advanced tab** (lyrics field) | Your lyrics pass through **verbatim** — best for custom text, explicit content, or a chosen language. |
| **Lyrics embedded in the prompt** | If you paste `Verse 1:` / `[chorus]` / `Bridge:` blocks in the prompt with an empty lyrics field, Wavesmith **splits** style from sung text automatically (no Simple Mode rewrite). |
| **Mixed languages** (e.g. English + Russian) | Detected as mixed → engine `unknown` + LM language override disabled. Quality is **best-effort** — true per-section code-switching is not supported by ACE-Step. |
| **API** | `POST /api/generate` accepts optional `vocalLanguage` (`en`, `ru`, `ja`, … or aliases like `Russian`). |

For a fully Russian (or Spanish, Japanese, etc.) vocal, put lyrics in **Advanced → Lyrics** and set `vocalLanguage` via the API until the UI picker ships.

The lyric writer honors a `language` field on `/api/lyrics` for drafting multilingual text before you forge.

---

## Troubleshooting

The in-app **Guide → If something goes wrong** covers the common cases in plain words. For the rest:

### The banner says the music engine isn't running

Quit Wavesmith and start it again — the engine starts with it. From a terminal, engine messages are prefixed with `[engine]`.

### The banner says the engine is starting for a long time

The first start loads several GB of models — normal once. After that it takes about 45 s.

### The model download stalls

See the direct-download fallback in `docs/DECISIONS.md`, then run `wavesmith setup` again.

### Splitting into stems fails

Check that Demucs is installed: `demucs --help`. Run `wavesmith setup`, or by hand:

```bash
uv tool install --python 3.12 --with "torchaudio<2.9" --with soundfile demucs==4.0.1
```

### MIDI export fails

Check that Basic Pitch is installed: `basic-pitch --help` (its first run takes about 30 s). Run `wavesmith setup`, or by hand:

```bash
uv tool install --python 3.12 --with "setuptools<81" --with onnxruntime --with "scipy==1.11.4" "basic-pitch[onnx]"
```

MIDI is **approximate** — single-line parts work best. Try a stem (bass, vocals) in place of the full song.

### `Request failed (404)` during development

The app on port 3000 is not running, or you opened the engine's port (8001). Use `./scripts/dev.sh` and **http://127.0.0.1:3000**.

---

## For developers

### From a checkout

```bash
git clone https://github.com/siriusbontea/wave-smith.git wavesmith
cd wavesmith
./scripts/setup.sh     # idempotent; --no-engine / --no-audio-tools to skip the heavy parts
./scripts/dev.sh       # engine + hot-reload app
```

| Process | URL | Role |
|---------|-----|------|
| ACE-Step engine | `http://127.0.0.1:8001` | Music generation |
| Wavesmith app | **`http://127.0.0.1:3000`** | UI + API — open this one |

Both bind to this computer only, and the app refuses requests that come from other machines or other websites.

### Scripts

| Script | When to use |
|--------|-------------|
| `install.sh` | What end users run (see Install) |
| `scripts/setup.sh` | First time, and after an update that changes the engine pin |
| `scripts/dev.sh` | Daily development (engine + hot-reload app) |
| `scripts/start.sh` | The built app + engine; rebuilds only after the code changed. `wavesmith` runs this |
| `scripts/build-mac-app.sh` | Build `Wavesmith.app` (see below) |
| `scripts/smoke.sh` | Check the full pipeline against the real engine |
| `pnpm guide:shots` | Re-take the pictures in the in-app guide |

### Demo mode

Set `MOCK_ENGINE=1` in `.env` (or install with `--demo`). Songs complete at once using the bundled `public/demo-clip.mp3`; no engine, no GPU. The test suite runs this way.

### Checks

```bash
pnpm typecheck
pnpm lint
MOCK_ENGINE=1 pnpm test
MOCK_ENGINE=1 pnpm build
MOCK_ENGINE=1 pnpm test:e2e
```

None of them needs the engine, the network or an account.

### The Mac app

`scripts/build-mac-app.sh` builds `build/Wavesmith.app`: a small native window around the installed copy of Wavesmith. It starts the engine and the app, shows the UI, and stops both on quit. It holds no copy of the app or the models, so `wavesmith update` updates it too.

By default it is signed *ad hoc*, which runs on the Mac that built it. To hand it to other people it must be signed with a **Developer ID Application** certificate and notarized by Apple:

```bash
xcrun notarytool store-credentials wavesmith-notary --apple-id <you> --team-id <TEAMID>
CODESIGN_IDENTITY="Developer ID Application: Your Name (TEAMID)" \
NOTARY_PROFILE=wavesmith-notary scripts/build-mac-app.sh
```

That path is written but has not been run — it needs the certificate. A shared copy still expects Wavesmith to be installed on that Mac and shows the install command when it is not.

### Configuration

Everything is optional and documented in [`.env.example`](.env.example). Common ones:

| Variable | Default | Notes |
|----------|---------|-------|
| `PORT` | `3000` | App port |
| `ENGINE_URL` | `http://127.0.0.1:8001` | ACE-Step REST API |
| `DATA_DIR` | `./data` | Library, songs, saved keys |
| `MOCK_ENGINE` | `0` | `1` for demo mode |
| `LYRICS_MODEL` | `dolphin3:8b` | Starting Ollama model; the app's own setting wins once you choose one |

### Where files live (`DATA_DIR`, default `./data`)

| Path | Contents |
|------|----------|
| `data/wavesmith.db` | Library metadata (songs, jobs, stems, MIDI tracks) |
| `data/audio/<song-id>/take.wav` | Master audio (+ cached `take.mp3`) |
| `data/audio/<song-id>/stems/` | Demucs stems (`vocals`, `drums`, `bass`, `other`) |
| `data/audio/<song-id>/midi/` | Basic Pitch MIDI exports (`master`, stem names) |
| `data/secrets.json` | Keys you saved for outside services — readable only by your account |
| `data/grok-cli/` | The Grok CLI's private settings folder (no login is kept here) |

**Settings → Your files** shows these folders.

---

### Architecture (short)

```
Browser  →  Wavesmith (Next.js @ :3000)  →  ACE-Step REST API (@ :8001)
                ├── SQLite (library, jobs, settings)
                ├── ./data/audio
                ├── Demucs CLI (stems) · Basic Pitch CLI (MIDI)
                ├── lyric writer: Ollama | Grok CLI | API key | off
                └── optional hosted music engine in place of ACE-Step
```

- One in-process job queue (one request at a time toward the engine)
- `EngineClient`, `TextWriter` and `LyricsClient` seams with mock versions — tests never need a GPU or the network
- Audio served with HTTP **Range** support (seeking depends on it)

Deep dives: [`AGENTS.md`](AGENTS.md), [`docs/ENGINE_NOTES.md`](docs/ENGINE_NOTES.md), [`docs/DECISIONS.md`](docs/DECISIONS.md), [`docs/PROVIDERS.md`](docs/PROVIDERS.md). Milestone build spec (historical): [`wavesmith-claude-code-spec.md`](wavesmith-claude-code-spec.md).

---

## Responsible use

Wavesmith wraps open-source models for **local, personal** music creation. You are responsible for how you use generated audio — respect copyright, likeness rights, and platform policies. If you turn on an outside service, its terms apply to what you send it. [ACE-Step](https://github.com/ACE-Music/ACE-Step-1.5) includes its own responsible-use guidance upstream.

If you distribute modified versions of Wavesmith, the GPL v3 requires you to provide corresponding source and preserve license notices.

---

## Roadmap

Post-MVP ideas (not built here): Cover/Repaint/Extend, engine-native stems, LoRA UI, voice-to-prompt, SSE job updates, a desktop app for Linux — see spec §14 in `wavesmith-claude-code-spec.md`.

---

## License

**Wavesmith** is free software licensed under the [GNU General Public License v3.0](LICENSE) (or later, at your option).

Copyright © 2026 Sirius T.Bontea.

**Author:** Sirius T.Bontea

For git commits in this repo, use the author identity documented in `AGENTS.md`. Do not add AI co-author trailers.

### Third-party components

- **[ACE-Step 1.5](https://github.com/ACE-Music/ACE-Step-1.5)** — music engine (MIT; cloned at setup, not vendored in git). Wavesmith communicates with it as a separate process.
- **Interface typefaces** — bundled from the `@fontsource` packages so the app never fetches fonts at run time or build time; each is under the SIL Open Font License 1.1, except Syncopate (Apache 2.0).
- Other dependencies — see `package.json` and `pnpm-lock.yaml`; each package retains its own license.
