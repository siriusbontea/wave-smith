# Other lyrics services, with your own key

Wavesmith is local by default. Everything on this page is optional and off until you turn it on in Settings → Connection → **Another service (your own key)**. It helps with words only. The song is still forged on this computer. Grok has its own two modes; see the [README](../README.md#optional-grok-hybrid-lyrics-and-a-song-plan-only) and [GROK-SUBSCRIPTION.md](GROK-SUBSCRIPTION.md).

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

Each time you choose **Write with …**, one request goes to the service you chose. It holds your song description, style tags, language, whether you asked for explicit lyrics, the model name, and Wavesmith's songwriting instructions. Lyrics you typed in the description go with it. The lyrics box, your audio and your library are not sent.

With a custom address on this computer, Wavesmith sends the request nowhere else. What that server does with it is up to that server.

## Content rules

Each service applies its own rules and may refuse a request. Google's policy prohibits sexually explicit content, so explicit lyrics are likely to be refused there. Wavesmith adds no filter of its own.

**Unrestricted lyrics** in Settings keeps every one of these services out, custom addresses included. Only the local writer is used.

## When it fails

Wavesmith says what happened (no answer, a rejected key, no credit, a limit, a refusal, too slow) and uses the local lyrics writer when Ollama is running. If it is not, you write the words yourself. It says "declined" only when that is certain: the service marked the answer as refused, or the whole answer is a short standard refusal. Otherwise it says the answer had no lyrics it can use. Wavesmith does not retry, and it never tries a second paid service. If you close or reload the page, or leave Create, a request still waiting in line is not sent and a running one is stopped. The service may still charge for a request it had already received. The same goes for a page closed on a paired phone.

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

A key for OpenAI, Google Gemini or OpenRouter is sent only to that service. A key you save for the custom address is sent only to that server: if you move the address to another server, the saved key is deleted.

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
