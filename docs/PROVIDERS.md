# PROVIDERS.md — optional outside services, and where each fact came from

Wavesmith is local by default: music is made by ACE-Step on this computer and
lyrics by a model in Ollama, and with those two choices nothing leaves the
machine. Everything on this page is **optional** and **off until someone turns
it on** in Settings. Each uses the person's own account; Wavesmith ships no key
and proxies nothing.

The app-side description of every choice lives in one file,
`lib/providers/catalog.ts`. This page records the sources behind it. All of it
was read from the providers' published documentation on **2026-12-22**; these
services change often, so re-check before relying on a detail.

## What was actually run, and what was not

| Path | Status |
| --- | --- |
| Local music engine (ACE-Step) | Run on macOS / Apple Silicon. |
| Local lyric writer (Ollama) | Run on macOS / Apple Silicon. |
| Grok subscription through the Grok CLI | **Run live**: connection test, description polish, title ideas and a full lyric, through the app. |
| API-key lyric writers (xAI, OpenAI, Gemini, OpenRouter, custom) | Built from the documentation and covered by unit tests against a stubbed server. **Not run against a live account.** |
| ElevenLabs Music | Built from the documentation, unit-tested against a stubbed server. **Never run against a live account** — labelled Experimental in the app. |
| Google Lyria | Same: built from the documentation, **never run live**, labelled Experimental. |

## Content rules — said plainly

Wavesmith adds no filter of its own on any path (AGENTS.md invariant 6). A
hosted service applies its own rules and can refuse or soften a request; the
app shows that next to each choice, with a link to the service's published
rules, and shows a refusal as a refusal rather than as an app error.

| Service | Published rules | Checked |
| --- | --- | --- |
| xAI | https://x.ai/legal/acceptable-use-policy | **Could not be opened by an automated check** (the site answers 403 to scripts); the link is shown as xAI publishes it. Open it in a browser. |
| OpenAI | https://openai.com/policies/usage-policies/ | Loads. |
| Google (Gemini, Lyria) | https://policies.google.com/terms/generative-ai/use-policy | Loads. Prohibits sexually explicit content, which is why the app says explicit lyrics are likely to be refused. |
| OpenRouter | https://openrouter.ai/terms | Loads. Rules depend on the model chosen. |
| ElevenLabs Music | https://elevenlabs.io/music-terms | Loads. Prohibits artist, songwriter, song, album, publisher and label names and recognisable existing lyrics in a request. |

## Lyric writers

### Grok subscription (through the Grok CLI)

xAI offers no sign-in that a third-party app may use with a Grok subscription,
so Wavesmith drives the person's own installed and signed-in `grok` command
(tested with version 1.0.116). It is not the xAI API and needs no key.

How the app runs it (`lib/writer/grok-cli.ts`):

- one request per run, in an empty folder, with the tool list restricted so the
  command cannot read or change files — `--always-approve` is never passed;
- a private settings folder under `DATA_DIR/grok-cli`, so personal Grok rules
  and plugins do not leak into lyric requests; only the location of the
  existing login is pointed at (`GROK_AUTH_PATH`) — the login file is never
  read or copied by Wavesmith;
- the CLI keeps a transcript of every run (the request and the lyric it
  wrote) and a search index with a second copy; Wavesmith deletes both when
  the run ends. Checked live: after a request, no file in that folder contains
  the request text.

Requests count against the Grok plan. The button is labelled "Connect Grok
(uses the Grok CLI)" — Wavesmith is not affiliated with xAI.

Reusing the Grok CLI's own sign-in identity inside Wavesmith (as some other
tools do) was considered and ruled out: that identity belongs to xAI's app, and
using it without xAI's written agreement would put users' accounts at risk.

### API key

Any service that speaks the OpenAI chat format (`lib/writer/openai-compat.ts`).
The model list is fetched live from the service.

| Preset | Address | Create a key | Source |
| --- | --- | --- | --- |
| xAI (Grok) | `https://api.grok.com/v1` | https://console.x.ai (answers 403 to scripts; opens in a browser) | https://docs.grok.com/developers/models |
| OpenAI | `https://api.openai.com/v1` | https://platform.openai.com/api-keys | https://developers.openai.com/api/reference/resources/chat |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` | https://aistudio.google.com/apikey | https://aistudio.google.com/docs/openai |
| OpenRouter | `https://openrouter.ai/api/v1` | https://openrouter.ai/keys | https://openrouter.ai/docs/quickstart |
| Another server | whatever you enter | — | LM Studio, llama.cpp and similar; on this computer nothing leaves it |

### On this computer (Ollama)

Model tags and download sizes used by the setup screen
(`lib/setup/recommend.ts`), from https://ollama.com/library:

| Model | Download |
| --- | --- |
| `dolphin3:8b` | 4.9 GB |
| `gemma4:12b-it-qat` | 7.2 GB |
| `gemma4:26b-a4b-it-qat` | 16 GB |
| `gemma4:31b` | about 20 GB |

Downloads go through Ollama's own `POST /api/pull` (https://docs.ollama.com/api).

**Which model is recommended** is Wavesmith's own rule of thumb, not a
published figure: leave 16 GB for the music engine and the system, then pick
the largest model whose download is at most (memory − 16 GB) ÷ 1.2. It has been
exercised on one 32 GB Mac. Treat it as a starting point.

## Music engines

Hosted music is offered for people who already pay for one of these services.
Both are labelled **Experimental** because neither has been run against a live
account.

### ElevenLabs Music (`lib/engine/elevenlabs.ts`)

- `POST https://api.elevenlabs.io/v1/music`, header `xi-api-key` —
  https://elevenlabs.io/docs/api-reference/music/compose
- Capabilities and limits — https://elevenlabs.io/docs/overview/capabilities/music
- Models named in the documentation: `music_v2_5`, `music_v2`.
- A song is 3 seconds to 10 minutes. With lyrics, Wavesmith sends a
  composition plan (sections of 3–120 seconds, at most 30 lines of at most 200
  characters each); without, a plain prompt.
- A refusal comes back as `bad_prompt` with suggested wording, which the app
  shows as the service's answer.
- Tempo, key, time signature and seed are not sent. Each take is a separate
  paid request. Paid plan required: https://elevenlabs.io/pricing

### Google Lyria (`lib/engine/lyria.ts`)

- `POST https://generativelanguage.googleapis.com/v1beta/interactions`, header
  `x-goog-api-key`, `Api-Revision: 2026-05-20` —
  https://aistudio.google.com/docs/music-generation and
  https://aistudio.google.com/docs/interactions-overview
- Models named in the documentation: `lyria-4`, `lyria-3.5`.
- There is no length setting; Wavesmith asks for a length in words and the
  result may differ.
- Blocks are reported with a reason (`prohibited_content`, `recitation`,
  `safety`, `blocklist`, `content_blocked`), which the app shows as the
  service's answer.
- Every file carries a SynthID watermark and C2PA metadata. Paid tier required:
  https://aistudio.google.com/docs/pricing

### What about Grok for music?

xAI publishes no music-generation model, so a Grok subscription can write
lyrics, polish descriptions and suggest titles, but cannot make the audio.

## Where keys are kept

Keys entered in Settings are saved in `DATA_DIR/secrets.json`, readable only by
your user account (file mode 0600). They are sent only to the service they
belong to and are never shown again in the app or returned by its API — only
"saved" or "not saved". An environment variable (see `.env.example`) is used
when no key is saved in the app.

## The local music engine

ACE-Step 1.5, pinned to v0.1.8 — https://github.com/ACE-Music/ACE-Step-1.5
(the project moved from `ace-step/ACE-Step-1.5`; the old address redirects).
The planning-model sizes on the setup screen are the download sizes reported by
the model host for the 0.6B (1.4 GB) and 4B (8.4 GB) models and the engine's
own figure for the 1.7B model (about 3.4 GB). Which planning model is
recommended is the engine's own verdict: once the engine is installed, the
setup screen runs the engine's hardware check (`acestep/gpu_config.py`) and
shows its answer. Before that it shows an estimate from a port of the same
table (`lib/setup/recommend.ts`) and says it is an estimate.
