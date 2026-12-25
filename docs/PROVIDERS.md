# Other services, with your own key

This page is about lyrics services first, then [hosted music engines](#hosted-music-engines-experimental).

Wavesmith is local by default. Everything on this page is optional and off until you turn it on in Settings → Connection → **Another service (your own key)**. It helps with words only. Where the song is made is a separate choice, [Music engine](#hosted-music-engines-experimental), and that is this computer unless you change it. Grok has its own two modes; see the [README](../README.md#optional-grok-hybrid-lyrics-and-a-song-plan-only) and [GROK-SUBSCRIPTION.md](GROK-SUBSCRIPTION.md).

## Not tested with real accounts

These presets were **not run against a live account**. On 2026-12-24 the addresses, the suggested model names and the rules pages were checked on the providers' own public pages, listed [below](#where-these-facts-come-from). The request, the key header, the error messages and the fallback are covered by tests that use stand-in replies, and the custom address was tried with a small stand-in server on the same computer. If a preset does not work for you, the model name is the first thing to check.

## The services

| Service | Address | Suggested model | Get a key | Its rules |
|---------|---------|-----------------|-----------|-----------|
| OpenAI | `https://api.openai.com/v1` | `gpt-6.2-sol` | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) | [Usage policies](https://openai.com/policies/usage-policies/) |
| Google Gemini | `https://generativelanguage.googleapis.com/v1beta/openai` | `gemini-helium` | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) | [Prohibited use policy](https://policies.google.com/terms/generative-ai/use-policy) |
| OpenRouter | `https://openrouter.ai/api/v1` | `openrouter/auto` | [openrouter.ai/keys](https://openrouter.ai/keys) | [Terms](https://openrouter.ai/terms), plus the rules of whoever runs the model |
| Custom address | the one you enter | none | from that server, if it needs one | whatever that server applies |

You can change the model name in Settings. You pay the company directly, at the price of the model you pick. `openrouter/auto` lets OpenRouter pick the model each time, and the price follows its pick.

## What is sent

Each time you choose **Write with …**, one request goes to the service you chose. It holds your song description, style tags, language, whether you asked for explicit lyrics, the model name, and Wavesmith's songwriting instructions. Lyrics you typed in the description go with it. The lyrics box is not sent.

Two smaller buttons ask the same service, also with one request each time:

- **Improve description** on Create sends the description (the first 2,000 characters) and whether the song is instrumental.
- **Suggest titles** on a song's page sends that song's description (the first 2,000 characters) and the lyrics in its lyrics box (the first 10,000).

Your audio, and the rest of your library, are never sent. The draft on Create is kept in your browser only.

With a custom address on this computer, Wavesmith sends the request nowhere else. What that server does with it is up to that server.

## Content rules

Each service applies its own rules and may refuse a request. Google's policy prohibits sexually explicit content, so explicit lyrics are likely to be refused there. Wavesmith adds no filter of its own.

**Unrestricted lyrics** in Settings keeps every one of these services out, custom addresses included. Only the local writer is used. It does not change the music engine: with a hosted one selected, your lyrics still go to that company to be sung.

## When it fails

Wavesmith says what happened (no answer, a rejected key, no credit, a limit, a refusal, too slow) and uses the local lyrics writer when Ollama is running. If it is not, you write the words yourself. It says "declined" only when that is certain: the service marked the answer as refused, or the whole answer is a short standard refusal. Otherwise it says the answer had no lyrics it can use. The same rules hold for **Improve description** and **Suggest titles**: an answer without the JSON object that was asked for is not used and not shown. Wavesmith does not retry, and it never tries a second paid service. If you close or reload the page, or leave Create, a request still waiting in line is not sent and a running one is stopped. The service may still charge for a request it had already received. The same goes for a page closed on a paired phone.

Wavesmith does not show the service's own error text, because some services repeat part of the key in it.

A hosted service gets two minutes to answer and a custom address three. A reply over 1 MB, or lyrics over 30,000 characters, are discarded. So is an answer the service marks as unfinished. Control characters and marks that change the text direction are removed; the words are not changed.

## Where the key lives

A key saved in Settings is a file in the data folder, marked so that only your user account can open it (mode `0600`). A drive that ignores ownership, as some external drives do on a Mac, does not enforce that. If your data folder is on one, other accounts on the computer may be able to read the file. An environment variable, if set, is used instead.

| Service | File | Environment variable |
|---------|------|----------------------|
| OpenAI | `data/openai-api-key` | `OPENAI_API_KEY` |
| Google Gemini | `data/gemini-api-key` | `GEMINI_API_KEY` |
| OpenRouter | `data/openrouter-api-key` | `OPENROUTER_API_KEY` |
| Custom address | `data/custom-service-api-key` | `LYRICS_API_KEY` |
| ElevenLabs Music (a music engine) | `data/elevenlabs-api-key` | `ELEVENLABS_API_KEY` |

A key for OpenAI, Google Gemini or OpenRouter is sent only to that service. The Google Gemini key is also the one Google Lyria uses, if you select that music engine. A key you save for the custom address is sent only to that server: if you move the address to another server, the saved key is deleted.

`LYRICS_API_KEY` is different. It is sent to whatever custom address is set, also after you change the address. Settings says so next to the address box. If a new server should not get that key, unset the variable and restart Wavesmith before you save the new address.

No key is in the database, the logs or a library export, and the app never shows it again: Settings says that a key is saved and shows its last four characters. Saved keys you are not using are listed under **Other saved keys** in every mode, with a button to remove them.

A paired phone can use the service you chose. It cannot choose one, see the address or the key's last four characters, or change any of it.

## Which custom addresses are allowed

- `https://` to any server.
- `http://` only to this computer: `127.0.0.1`, `localhost` or `::1`, for example a model server such as LM Studio or llama.cpp. On a network, plain http would let others read your key and your words.
- Not Wavesmith's own ports: the app, the music engine (8001) and the phone door (8787).
- Not an address with a password, a `?` or a `#` in it.

If the server answers with a redirect, Wavesmith stops. Enter the final address instead.

## Where these facts come from

Each page below was opened on 2026-12-24 and showed the name or address next to it.

| Fact | Page opened |
|------|-------------|
| OpenAI chat endpoint | https://developers.openai.com/api/reference/resources/chat |
| `gpt-6.2-sol`, described as "our go-to model for everyday work", with Chat Completions among its supported endpoints. On that date the page gave $2 per million tokens in and $10 out; the flagship model was listed at $8 and $40 | https://developers.openai.com/api/docs/models/gpt-6.2-sol |
| OpenAI model list | https://developers.openai.com/api/docs/models |
| Gemini address, and `gemini-helium` in its chat examples | https://aistudio.google.com/docs/openai |
| `gemini-helium`, listed as stable | https://aistudio.google.com/docs/models/gemini-helium |
| Gemini model list | https://ai.google.dev/gemini-api/docs/models |
| OpenRouter chat endpoint | https://openrouter.ai/docs/api/api-reference/chat/create-a-chat-completion |
| `openrouter/auto`, which "works like any other model slug" | https://openrouter.ai/docs/guides/routing/routers/auto-router |
| OpenRouter model list | https://openrouter.ai/models |
| The three rules pages | the links in the first table |

The pages where you create a key ask for a sign-in. Google's and OpenRouter's led to a sign-in page, so nothing behind it was seen. Providers rename and retire models, so follow **See the models** in Settings for the current list.

## Hosted music engines (experimental)

Settings → Engine → **Music engine** decides where new songs are made. **This computer** is the default. **ElevenLabs Music** and **Google Lyria** are there for people who already pay for one of them.

### Not run against a live account

Both were written from the published API documents on 2026-12-24. **Neither has been run with a real key.** The tests use stand-in replies and never contact a provider. Expect something to need fixing the first time someone tries one.

### How they are chosen

Only by you, in Settings on the computer. A key in the environment or in the data folder selects nothing. A paired phone can forge with the selected engine, and that costs what it costs on the computer, but it cannot change the engine or a key. Demo mode (`MOCK_ENGINE=1`) always wins. The choice stays open while the local setup is running, failed or stopped, and `wavesmith start` opens the app without a local engine.

You can choose a hosted engine while setup is running, but **Forge** waits until setup has finished, failed or stopped. The installer closes its own page when it ends, and a song you pay for would be lost with it. If the installer was killed, its last progress note stops counting after a restart of the computer, or after two hours.

The engine is looked up once, when a job starts. If you switch to a hosted engine while a song is waiting, that song is not sent there: the job fails and says so. Wavesmith never moves a song from one engine to another by itself.

### What is sent

| | ElevenLabs Music | Google Lyria |
|---|---|---|
| Address | `https://api.elevenlabs.io/v1/music` | `https://generativelanguage.googleapis.com/v1beta/interactions` |
| Model | `music_v2_5` | `lyria-4` |
| Key | `ELEVENLABS_API_KEY` or the one saved in Settings | the Google Gemini key: `GEMINI_API_KEY` or the one saved in Settings |
| Account | paid accounts only | paid tier only |
| Your lyrics | one section per tag. Lines over 200 characters are broken between words, and sections over 30 lines continue in the next one | in the prompt, under `Lyrics:` |
| Length | sent as a number. With your own lyrics it is shared between the sections, 3 seconds to 2 minutes each, so few sections can make the song shorter than you asked. On Auto, Wavesmith allows 4 seconds a line | asked for in words. Google says about 45 seconds to 5 minutes |
| Tempo, key, time signature, language | asked for in words | asked for in words |
| Seed | not sent | not sent |

The description, style and lyrics go to that company. Your library does not. Each variation is a separate request, one after another, and the company charges your account by its own prices. Create says how many requests **Forge** will send. **Test generation** is refused while a hosted engine is selected.

ElevenLabs accepts a prompt of up to 4,100 characters. The description box holds 2,000, which is Wavesmith's own limit; the style and the settings asked for in words are added to that.

ElevenLabs reads words in curly braces, such as `{scratching}`, as directions and not as lyrics.

For Google, Wavesmith sets `store` to `false`. Otherwise Google keeps the request and the answer, for 55 days on the paid tier by its own description. Google puts an inaudible SynthID watermark in the audio.

### Content rules

The company's own rules apply, and it may refuse a song. ElevenLabs does not allow artist names, song titles or a substantial part of an existing song's lyrics. Google prohibits sexually explicit content. Wavesmith adds no filter of its own.

### What comes back

The song page and the library say which engine made a song. The length shown is measured from the file, not taken from the request. The file is saved as it arrived, normally an MP3, so there is no WAV to download. If you gave no lyrics, Google's are saved with the song when they have section tags. ElevenLabs sends only the audio, so the words it sings are not known to Wavesmith.

Splitting into parts, notes files and lyric timing work on these songs like on any other, when their tools are installed. The full installer installs them. `--demo` does not ([what is missing then](LINUX_CUDA.md#with-a-hosted-music-engine)). **Regenerate a section**, **Make it longer** and **Enhance** need the engine on this computer. While a hosted engine is selected they are refused, with a note to switch back.

### When it fails

The job says what happened: no key, a rejected key, payment, a limit, a refusal, no connection, too slow. Wavesmith does not retry and does not try another engine. The company's own error text is not shown, because it can repeat part of a key.

Finished songs are kept. Each one is saved as soon as it has arrived and been checked. If the third of three fails, the first two are in your library, no other request is sent, and the job says "2 of 3 songs were made and saved" and why the third failed. A song that arrived but could not be saved, and one that was not asked for, are counted separately. In the queue that shows as a warning. If no song was made, the job reads as failed. Songs made on this computer are still saved all together or not at all.

Each request gets five minutes. If Wavesmith stops waiting, it closes the connection. Neither company says whether that avoids the charge.

An answer is saved only if it starts like an MP3 or WAV and `ffprobe` can read it, whatever type the company gives it. Redirects are not followed. Answers over 40 MB (ElevenLabs) or 24 MB (Google) are dropped. Those two caps are Wavesmith's own limits, not the companies'. They leave room for the longest song at 192 kbps, the default both companies state: about 15 MB for ten minutes, and about 10 MB for five minutes in Google's base64 text.

### Stopping, and restarts

**Stop** in the queue on Create ends a forge that is waiting or running, also from a paired phone. No other song is asked for, the connection is closed, and finished songs are kept. The company may still charge for the song it was making. Only forges with a hosted engine have this button.

Choosing another music engine while a forge is running lets the current song finish and be saved, and asks for no more. A forge that is still waiting is not sent. If you chose **This computer**, it is made there.

If Wavesmith quits, crashes or restarts, it sends nothing by itself afterwards:

- A forge that was waiting ends with a note that nothing was sent.
- A forge that was running ends with a note that the company may charge for it. Songs that were already saved are kept. One that was still being made or checked is lost.

### Where the music engine facts come from

Each page was opened on 2026-12-24.

| Fact | Page opened |
|------|-------------|
| ElevenLabs address, body, sections, limits, audio as the answer | https://elevenlabs.io/docs/api-reference/music/compose |
| ElevenLabs prompt limit of 4,100 characters (`prompt`, `maxLength`), default format `mp3_48000_192` for this model (`output_format`) | https://elevenlabs.io/docs/api-reference/music/compose |
| `xi-api-key` | https://elevenlabs.io/docs/api-reference/authentication |
| `music_v2_5` as the most advanced model, `music_v1` leaving on January 31, 2027, 3 seconds to 10 minutes, paid accounts | https://elevenlabs.io/docs/overview/capabilities/music |
| Refusals for artist names and lyrics (`bad_prompt`, `bad_composition_plan`) | https://elevenlabs.io/docs/eleven-api/guides/cookbooks/music |
| Tempo and key in words, lyrics written when none are given | https://elevenlabs.io/docs/overview/capabilities/music/best-practices |
| ElevenLabs error codes | https://elevenlabs.io/docs/eleven-api/resources/errors |
| ElevenLabs music rules | https://elevenlabs.io/music-terms |
| Lyria address, `lyria-4`, headers, answer, length, lyrics, 192 kbps MP3 by default, refusal codes, watermark | https://aistudio.google.com/docs/music-generation |
| `Lyrics:` header, tempo and key in words | https://aistudio.google.com/docs/lyria-prompt-guide |
| `store` and the 55 days | https://aistudio.google.com/docs/interactions-overview |
| `status` values | https://aistudio.google.com/api-reference/interactions-api/create-interaction |
| Google error codes | https://aistudio.google.com/docs/api-errors |
| Paid tier only | https://aistudio.google.com/docs/rate-limits |
| Google's rules | https://policies.google.com/terms/generative-ai/use-policy |

**Not stated on those pages:** how ElevenLabs treats a time signature given in words, whether closing the connection avoids a charge, and how long a request can take at ElevenLabs. The pages where you create a key ask for a sign-in, so nothing behind it was seen.
