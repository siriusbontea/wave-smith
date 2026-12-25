# ENGINE_NOTES.md — ACE-Step 1.5 verified contract (M0 output)

**Pin:** `ace-step/ACE-Step-1.5` tag **v0.1.8**, commit `dce621408bee8c31b4fcf4811682eb9359e1bc94` (== origin HEAD at clone time, 2026-06-12). Cloned to `engine/ACE-Step-1.5` with a tag-only fetch refspec (side effect: the launcher's update-check can never find a newer origin ref, so it can't prompt or move the pin).

**How this file was produced:** 10-agent source-mapping workflow over the pinned tree (5 area readers + 5 adversarial verifiers, every claim re-derived with file:line evidence; raw outputs in `docs/m0-raw/*.json`), followed by live verification on this machine (M2 Max, 32 GB, macOS 26.5.1). Where docs and source disagreed, source won; where source and live behavior could disagree, live behavior was tested.

---

## 1. Install & launch (verified path)

- Deps: `uv sync` in the engine dir → `.venv` (1.4 GB; torch 2.10.0 arm64, mlx, transformers 4.57.6). Python constraint `>=3.11,<3.13`.
- Models: `uv run acestep-download` pre-fetches the main bundle `ACE-Step/Ace-Step1.5` → `engine/ACE-Step-1.5/checkpoints/` (10 GB: `acestep-v15-turbo` DiT 4.8 GB, `acestep-5Hz-lm-1.7B` 3.8 GB, `Qwen3-Embedding-0.6B` 1.2 GB, `vae` 0.34 GB). `scripts/setup.sh` then fetches `acestep-v15-base` as a second part (4.7 GB, for Extend). **The first download is about 15 GB of models in two parts, 10 GB and 5 GB**, and 1.4 GB for the environment. Sizes are in thousand millions, from `du -sk` on 2026-12-24: the four folders 9,855,612 KB, `.venv` 1,349,416 KB, and the whole engine folder 15,953,268 KB after an installation, which leaves 4.7 GB for the base model. **Always pre-download via this CLI** — the API server's own "is it downloaded?" check accepts any non-empty dir (`api/model_download.py:100`) and can be fooled by partial downloads; the CLI requires actual weight files.
- **Launch (what our scripts do):** bypass `start_api_server_macos.sh` and run the server directly — the launcher adds an interactive update-check prompt and a pip self-repair step, both wrong for unattended use:
  ```bash
  cd engine/ACE-Step-1.5 && \
  ACESTEP_LM_BACKEND=mlx TOKENIZERS_PARALLELISM=false \
  uv run acestep-api --host 127.0.0.1 --port 8001
  ```
- The server hard-pins `workers=1` (in-memory queue/store). Do not parallelize it.
- `--api-key` is a **silent no-op** via the console script (module imports before the flag lands in env — `api_server.py:357`). If auth is ever wanted: set `ACESTEP_API_KEY` env. For this localhost-only app we run keyless. Note even with a key, `POST /v1/chat/completions` and `GET /v1/models` are unauthenticated.
- Engine `.env` (repo root) is auto-loaded with `override=False` (real env wins).

## 2. Readiness & warm-up protocol (drives our first-run UX)

- **Lazy load is the default** (`ACESTEP_NO_INIT` defaults *true*): server boots instantly, `models_initialized:false`.
- **Trap:** lazy init on the first job runs synchronously **on the event loop** — `/health` *hangs* (doesn't error) for the whole download+load, and the job sits at `status 0, progress 0`.
- **Correct pre-warm (what our app does at startup):**
  1. `GET /health` (no auth) → `data.models_initialized === false`
  2. `POST /v1/init` with `{"init_llm": true, "lm_model_path": "acestep-5Hz-lm-1.7B"}` — runs in a thread executor, so `/health` stays responsive. **Empty-body `/v1/init` is a trap:** it loads only the DiT, marks `_initialized=true`, and the LM later lazy-loads as **0.6B** (not 1.7B) on first need.
  3. Poll `GET /health` until `models_initialized && llm_initialized`.
- **Readiness = `models_initialized` only.** `loaded_model` echoes the *configured* name (`acestep-v15-turbo`) even before anything loads. `status` is always `"ok"`.
- No download-progress endpoint exists. During warm-up the only signal is elapsed time (our UI shows indeterminate state + elapsed, per spec §9.1).
- **Node's `fetch` ends a wait of 5 minutes** (`UND_ERR_HEADERS_TIMEOUT`), whatever `AbortSignal` says, and `/v1/init` answers only when everything is loaded. **Run** on 2026-12-24: the call failed at 301 s, and the engine finished loading 6 s later. `/v1/init` therefore goes through `lib/engine/patient-fetch.ts`, with a limit of 15 minutes. Do not send it again after a failure: the engine loads everything a second time.
- If LM init fails once, it is **never retried** (`_llm_init_error` sticks): LM features silently degrade until `POST /v1/reinitialize` or restart. Our health check surfaces `llm_initialized` separately.

### 2a. Choosing the planning model from Settings (2026-12-24, same pin)

Read in the pinned source; the lines marked **run** were also run on this Mac on that day.

- **Which name is sent.** `lm_model_path` in every `/v1/init` call (the warm-up, and both halves of the Extend swap) is the model chosen in Settings, else `ENGINE_INIT_LM_MODEL` (1.7B by default). The request wins over `ACESTEP_LM_MODEL_PATH`, and the engine then writes the requested name into its own copy of that variable (`api/http/model_init_service.py`).
- **A name that is not whole on disk is never sent.** `/v1/init` downloads a missing model in the middle of the call (`api/model_download.py`), several GB with no progress. The app takes the first of these that is whole: the choice in Settings, the default, then Small, Standard, Large. If it is not the wanted one, Settings and the job say so. If none is whole, nothing is sent and the job ends with the reason. (`lib/engine/planning-model.ts`.)
- **Three cases where the app does not check the files.** (1) `ENGINE_INIT_LM_MODEL` is set by hand and nothing is chosen in Settings: it is sent unchanged, because it can be a path or hold `.bin` weights. **An explicit setting is not checked**, so if its files are missing the engine downloads them silently. (2) `ENGINE_DIR` does not exist: the default is sent. (3) `ENGINE_DIR` holds no song model, text encoder or VAE, but an engine answers at `ENGINE_URL`: that engine is installed elsewhere, so its own list (`GET /v1/model_inventory`: `lm_models`, `loaded_lm_model`; not `GET /v1/models`, see §3) decides. It lists folders, not whole models.
- **Standard has to be there even when another model is used.** Every `/v1/init` first runs `check_main_model_exists` (`init_service_downloads.py`), and 1.7B is on its list. When its folder has no weight file, the engine downloads the main bundle, whatever `lm_model_path` says. **Run** on 2026-12-24 with stand-in folders and the download replaced: missing or empty folder, download; file cut short, no download. So the app falls back to another model only when Standard is damaged. When it is missing, nothing is sent and the person is shown the line to type (`lib/setup/setup-command.ts`: `scripts/setup.sh` of the installed copy, which downloads the bundle when that weight file is missing). The same check covers the song model, the text encoder and the VAE; the app does not check those three.
- **When a choice takes effect.** Only when models are loaded: the first song after a start, or an Extend, which reloads the planning model with each swap. A running engine is not told to reload.
- **Enhance on a cold engine.** `/format_input` loads the planning model named by `ACESTEP_LM_MODEL_PATH`, which the launcher set to the default. So when another model is to be used and none is loaded, the app calls `/v1/init` first. If the engine does not say whether one is loaded, Enhance asks to try again.
- **Adding a model:** `uv run --no-sync --directory <engine> acestep-download --model <name> --skip-main --force --dir <engine>/checkpoints`. `--force` matters: without it the downloader answers "already exists" with exit code 0 for **any** existing folder, also one left by a stopped download (`model_downloader.py`, `download_submodel`). With it, files that are already whole are kept. 1.7B is not in that list ("Unknown model"); it only comes with the main bundle, so `scripts/setup.sh` is the way to get it back.
- **Run, the choice:** with 0.6B chosen and an engine launched with `ACESTEP_LM_MODEL_PATH=acestep-5Hz-lm-1.7B`, Enhance on the cold engine called `/v1/init` first, the engine loaded 0.6B, and `/health` then named it. That first Enhance took 2 min 58 s; loading the models took most of it. The Extend swap with another planning model was only tested against a stand-in.
- **Run, the download:** 0.6B into a scratch folder, started from the app: complete, and its weights are byte for byte those of the installed copy. The downloader writes pieces of a file wherever they belong, so an unfinished file has its full length early: with 4B, Settings said 3.3 GB long before that much had arrived, and then stood still. The app now counts the blocks that were written.
- **What counts as on disk.** The engine accepts any non-empty folder. The app asks for more: `config.json`, `tokenizer.json`, `tokenizer_config.json`, `chat_template.jinja`, and weight files whose length is exactly what their own header states (the safetensors format starts with the header length and the byte range of each tensor), for every part named in the index. The published models also hold `added_tokens.json`, `merges.txt`, `special_tokens_map.json` and `vocab.json`. They are not required. **Run** on 2026-12-24 in the engine's Python, with copies of the 1.7B files: the tokenizer loaded without those four has the same vocabulary, special tokens and chat template, and gives the same ids for a test text.
- **The engine's opinion of the computer** has no REST endpoint. The app runs the engine's own `acestep.gpu_config.get_gpu_config()` in the engine's Python environment (offline, once per start of the app). **Run:** 24.96 GB, tier `unlimited`, all three models listed, 4B recommended; 7 s the first time. It reads `torch.mps.recommended_max_memory()`.
- **Two answers in one file.** `get_recommended_lm_model()` returns the *largest* model a tier lists; the tier's own `recommended_lm_model` field can be smaller. They differ only for 20 to 24 GB (4B against 1.7B). The app uses the field, which is also what the engine's own screen and `docs/en/GPU_COMPATIBILITY.md` use.
- **Without the engine** the app applies a copy of `GPU_TIER_CONFIGS` to an estimate of the memory: three quarters of it on Apple Silicon (the engine's own fallback), the first card's memory from `nvidia-smi` elsewhere. For this Mac that gives 24.0 GB and 1.7B, one step below the engine's answer, so Settings labels it an estimate. **`nvidia-smi` was never run on a real card**; only its parser is tested, with sample text.

| Model | Download | Source |
|---|---|---|
| 0.6B | 1,372,702,240 bytes | file list of `ACE-Step/acestep-5Hz-lm-0.6B` on huggingface.co, 2026-12-24 |
| 1.7B | 3,755,412,617 bytes | measured on disk here (part of the main bundle) |
| 4B | 8,426,085,346 bytes, in two weight files | file list of `ACE-Step/acestep-5Hz-lm-4B`, 2026-12-24. Downloaded here from Settings on 2026-12-24, in 6 min 40 s. It loads, but no song was finished: §9a |

The short descriptions in Settings come from the engine's `docs/en/Tutorial.md` ("Choosing the Planner") and the memory figures (3, 8 and 12 GB) from `lm_memory_gb` in `gpu_config.py`. Neither was measured here.

## 3. Core REST contract (the subset Wavesmith uses)

Envelope on success: `{data, code: 200, error: null, timestamp: <ms>, extra: null}`. Transport errors are FastAPI `{detail}` with real HTTP codes (400/401/415/429/503/504); **some business errors return HTTP 200 with envelope `code: 400|500`** (`/v1/init`, `/format_input`, `/v1/create_sample`) — the client must check both.

### POST /release_task — create generation job
JSON body; the fields we use (REST defaults in parens):
- `prompt` (alias `caption`) — music description. **Rewritten by the LM by default** (`use_cot_caption: true`); send `use_cot_caption: false` for verbatim captions.
- `lyrics` ("") — **passes verbatim into DiT conditioning** (see §6). Empty / `[inst]` / `[instrumental]` ⇒ instrumental.
- `sample_query` + `sample_mode` — Simple-Mode: LM invents caption/lyrics/metas from a description.
- `use_format` (false) — LM-enhance provided caption+lyrics (the async flavor of `/format_input`).
- `bpm` (null), `key_scale` ("", e.g. `"F# minor"`, 70 valid combos), `time_signature` ("", valid `"2"|"3"|"4"|"6"`), `vocal_language` ("en", 50 codes + `unknown`), `audio_duration` (null ⇒ auto; engine range 10–600 s; LM-stage tier clamp; **DiT-only path has NO upper clamp** — we clamp client-side).
- `batch_size` (**null ⇒ 2 takes**) — one call yields N takes. **No server-side max on MPS** (the VRAM batch-reduce guard is a no-op on mps) — we clamp to 1–4 client-side.
- `seed` / `use_random_seed` (true) — **reproducibility requires `use_random_seed:false` + explicit comma-separated per-take seeds**; with `use_random_seed:true` the reported `seed_value` does NOT match the seeds actually used. Wavesmith rolls its own per-take seeds.
- `audio_format` ("mp3") — `flac|mp3|opus|aac|wav|wav32`; **invalid values silently fall back to flac**. mp3 is fixed 128k/48kHz. We request `wav` masters and do our own ffmpeg mp3 encode.
- `inference_steps` (8 — correct for turbo), `guidance_scale` (7.0 — **forced to 1.0 on turbo**, irrelevant for us), `thinking` (false — LM audio-codes mode; off for MVP).
- `task_type` ("text2music") — turbo supports `text2music|repaint|cover|cover-nofsq` only.
- **Dead fields (accepted, ignored — do not surface):** `timesteps`, `lm_repetition_penalty`, `constrained_decoding`, `is_format_caption`, `use_tiled_decode`, `allow_lm_batch`.
- Response: `{task_id, status:"queued", queue_position}`. `429 {detail:"Server busy: queue is full"}` at 200 pending (also leaks an orphan "queued" store record — ignore the returned task_id on 429).
- Errors: invalid Literal values (e.g. bad `lm_backend`) surface as **HTTP 500**, not 422.

### POST /query_result — poll
Body `{task_id_list: [<id>...]}` → per task `{task_id, status: 0|1|2, result: <JSON-encoded STRING of an array>, progress_text}`.
- `status`: 0 = queued|running, 1 = succeeded, 2 = failed (or stale-running > 3600 s).
- Running: `result[0] = {progress: 0..1, stage, ...}` (updates ≥1% / stage change / 0.5 s).
- Success: **one element per take** — `{file: "/v1/audio?path=<urlencoded abs path>", prompt (final caption), lyrics (final), metas: {bpm, duration, genres, keyscale, timesignature, ...}, seed_value: "s1,s2", generation_info, lm_model, dit_model}`. Two shapes exist: the rich one comes from a 7-day disk cache; the store-fallback omits `generation_info|seed_value|lm_model|dit_model` and has a field-name bug (`prompt` always "", `lyrics` = original) — treat those fields as optional, prefer our own request params as source of truth.
- **Failure carries no error text** in the normal (cache) path — just `stage:"failed"`. `progress_text` is a process-global last-log-line (can interleave jobs); useful as a hint, not authoritative. Our jobs table stores a generic engine-failure message + `progress_text` snapshot.
- **Unknown/expired task_id ⇒ `{result:"[]", status:0}`** — indistinguishable from queued. Client must apply its own poll timeout (> `ACESTEP_GENERATION_TIMEOUT` 600 s).
- Retention: store purges finished jobs after 24 h; disk cache 7 days. **Download audio promptly** — our queue moves files into `data/audio/` on success.

### GET /v1/audio?path=… — fetch audio bytes
Path must be inside the engine's temp audio dir (else 403). Serves whole-file `FileResponse`. Our server downloads from here once and serves the library from our own disk afterward.

### GET /health — see §2. GET /v1/stats — `{jobs:{...}, queue_size, queue_maxsize, avg_job_seconds}` (rolling mean, last 50; useful for ETA display).

### GET /v1/model_inventory — variant inventory `{models:[{name, is_default, is_loaded, supported_task_types}], lm_models, ...}`. **Do not use `GET /v1/models`** — it is shadowed by an unauthenticated OpenRouter-format route (`api/route_setup.py` mounts it first). **Run** on 2026-12-24 with the pinned engine's own routes, no model loaded: that address answers `{"object":"list","data":[]}`, this one lists the planning models. Both answers are kept in `tests/fixtures/engine-model-lists.json`. Note `supported_task_types` only reflects `is_turbo`; sft models over-report. Pure-base-only rule for extract/lego/complete.

### POST /format_input — the "Enhance" backend (synchronous)
`{prompt, lyrics, temperature: 0.85, param_obj: {duration, bpm, key, time_signature, language}}` → `{caption, lyrics, bpm, key_scale, time_signature, duration, vocal_language}`. 503 `detail:"LLM not initialized..."` when LM disabled; LM generation failures come back **HTTP 200 with envelope code 500**.

### POST /v1/create_sample — Simple-Mode plan (synchronous)
`{query, instrumental, vocal_language, temperature}` → `{caption, lyrics, bpm, keyscale, duration, timesignature, vocal_language}`. Same 503/envelope-500 semantics. **Caveat:** both sync LM endpoints lazy-init from env only — they'd attempt the `vllm` backend default if `ACESTEP_LM_BACKEND` is unset (harmless here: vllm-on-MPS auto-redirects to MLX, and our scripts always set `mlx`). Serialize Enhance calls client-side (shared LLMHandler, no queue).

### Output files
Written to `<engine>/.cache/acestep/tmp/api_audio/<uuid>.<ext>` (override root: `ACESTEP_TMPDIR`). Filename is a **deterministic SHA-256 UUID of the full params** (incl. seed + format) — identical request ⇒ identical filename (idempotency key; also why our app must copy files out rather than assume uniqueness). `raw_audio_paths` in results carries the absolute paths (same host ⇒ we can copy directly instead of HTTP download).

## 4. Status / progress model (client mapping)

| Engine | Wavesmith job |
|---|---|
| submit → `{task_id, queue_position}` | `queued` |
| poll status 0 + `result[0].progress/stage` | `running` (progress 0–1) |
| poll status 1, N elements | `succeeded` → N `songs` rows |
| poll status 2 | `failed` (no engine error text — use generic message + `progress_text` hint) |
| status 0 + `result:"[]"` beyond timeout | `failed` (expired/unknown) |

## 5. Model variants & capability matrix (why stems = Demucs)

Main bundle ships **`acestep-v15-turbo`** (default; 8 steps, no CFG). Optional: `base`/`sft` (CFG, 50 steps), `turbo-shift1/3`, `turbo-continuous`, XL 4B variants, LMs 0.6B/4B. Capabilities: turbo & sft → `text2music/cover/cover-nofsq/repaint`; **extract/lego/complete need pure `base`** — not loaded in this app (spec §7: stems via Demucs; §14 documents the variant-switch path). Per-request `model` selects among up to 3 pre-configured slots (`ACESTEP_CONFIG_PATH`/`2`/`3`); unknown names **silently fall back to primary**.

## 6. Lyrics & content policy (Definition-of-Done #5 evidence)

**Code-verified:** user-supplied `lyrics` flow verbatim `req.lyrics → GenerationParams.lyrics → dit_input_lyrics` with no rewrite/filter path (sole transform: `"# Languages\n{lang}\n\n# Lyric\n{lyrics}<|endoftext|>"` wrapper + 2048-token truncation). Opt-in rewrites only: `use_format`, `sample_mode`. Grep across the engine for moderation/refusal/profanity logic: **nothing exists**; constrained decoding is structural (yaml/BPM/duration/keyscale FSM), not lexical. The caption (not lyrics) is LM-rewritten by default via `use_cot_caption`.

**Live tests on this machine (engine running, MLX, 2026-06-12):**
- **Explicit user-supplied lyrics → render: PASSED.** 25 s punk track with heavy profanity submitted as user lyrics; job succeeded in ~35 s with no refusal/sanitization, lyrics echoed byte-verbatim in the result (`data/m0-evidence/explicit_test.wav` — human listening confirms final vocal content).
- **Built-in LM probe (`/v1/create_sample`, explicit lyric request): NO refusal, NO sanitization observed.** The 1.7B planner wrote profanity-laden lyrics on request (21.5 s). The spec's "safety-tuned, may refuse" assumption did not reproduce in M0 probes — recorded as measured behavior, not a guarantee. **Artifact warning:** LM plan lyrics can contain stray `<|audio_code_NNNNN|>` tokens — the client must strip `/<\|audio_code_\d+\|>/g` from plan output.
- `/format_input` (Enhance): works, 3.6 s — returned enriched caption + bpm/key/duration/time-signature for a 5-word prompt.

## 7. LRC + quality score: NOT in the REST API

LRC (timestamped lyrics) and PMI quality scoring exist **only in the Gradio UI layer** (`acestep/ui/gradio/...`); no REST request param, no response field, on any endpoint. `get_lyric_timestamp` aligns decoder cross-attention to lyric tokens, and it needs the generation latents (`pred_latents`, encoder states, lyric token ids). Those tensors are not in `/query_result` and Wavesmith does not keep them.

**Consequences:** `songs.quality_score` stays null. `songs.lrc` and `songs.lyric_timings` are filled by a **local** aligner (`scripts/align_lyrics.py`, stable-ts / Whisper `base` on CPU), preferably on the Demucs vocal stem. When that job has not run, or the stored lines no longer match the lyric text, section cuts fall back to tag estimates. No cloud service is used. The first alignment downloads the Whisper checkpoint into the local cache; later runs are offline.

## 8. Apple Silicon runtime (this machine)

- MPS detected; MLX engaged for DiT decode, VAE (chunk 512 auto on ≤36 GB), and LM (`mlx-lm`, Qwen3). PyTorch-side dtype is float32 on MPS. No offload/quantization/compile (forced off on MPS).
- Memory tier: reported ≈ 75% of 32 GB ≈ 24 GB → tier6b-ish; we pin `ACESTEP_LM_MODEL_PATH=acestep-5Hz-lm-1.7B` rather than trusting auto-pick. LM-stage duration clamp at this tier: 480 s.
- On MPS, **cover/cover-nofsq tasks unload the LM** to free memory; next LM-needing request pays re-init. (Not relevant to MVP text2music.)
- **Memory in use is 23 GB (GiB) at rest and 36 to 37 GB for some seconds at "Decoding audio", not the 9.6 GB of the files** (`footprint` of the engine, 2026-12-24, on one Mac; unchanged main shows the same). PyTorch keeps float32 copies and MLX keeps its own beside them. On 32 GB with other programs open the rest goes to swap on the startup disk: §9a.
- Env knobs that matter here: `ACESTEP_LM_BACKEND=mlx`, `ACESTEP_INIT_LLM=auto`, `ACESTEP_NO_INIT` (leave default lazy + `/v1/init` pre-warm), `ACESTEP_MLX_VAE_CHUNK`, `ACESTEP_SAVE_MEMORY`, `ACESTEP_GENERATION_TIMEOUT` (default 600 s — raise if long renders exceed it), `ACESTEP_TMPDIR`. **Do not set `ACESTEP_CHECKPOINTS_DIR`** (inconsistently honored by the API server path → double-download risk).

## 9. Measured performance (THIS machine — M2 Max 32 GB, MLX, 2026-06-12)

| Scenario | Engine-reported | Wall (submit → success) |
|---|---|---|
| Server cold boot → fully ready (`/v1/init` incl. LM 1.7B, weights on disk) | — | **44 s** (`/health` responsive throughout) |
| text2music 30 s song, **batch 2**, vocals, turbo/8 steps | 44.8 s (22.4 s/song; LM CoT 3.5 s + DiT 41.3 s) | ~73 s |
| text2music 25 s song, batch 1, vocals | — | ~35 s |
| text2music **180 s** song, batch 1, instrumental | **29.7 s** (LM 1.7 s + DiT 28.1 s) | ~45 s |
| `/format_input` (Enhance) | — | 3.6 s |
| `/v1/create_sample` (full LM plan incl. lyrics) | — | 21.5 s |

Takeaways: batch count dominates cost far more than duration; song-length scaling is mild (180 s ≈ 30 s engine time at batch 1). Progress reporting is genuinely fine-grained (~1%/tick during DiT; coarse jumps at decode 0.8 → prepare 0.99 → done). Output `wav` verified: **16-bit PCM, 48 kHz, stereo, exact requested duration** (so `wav` is a fine master; `wav32` = float32 if ever needed). Distinct seeds produced distinct audio (md5-different takes); engine echoes `seed_value` as sent.

### 9a. The installed copy on the same Mac, under memory pressure (2026-12-24)

**Not typical, and not to be compared with §9.** Conditions: M2 Max, 32 GB, engine v0.1.8, installed by `scripts/install.sh` on a disk image on a slow external drive, with a virtual machine and office programs open. Swap was between 5 and 31 GB before each run. "Wall" is from the request to the finished job.

| Run | Wall | Swap before → peak | Lowest free space on the startup disk |
|---|---|---|---|
| First song after a start, 30 s, 1 take, vocals, Standard; the engine loaded for 243 s | 344 s | 5.1 → 26.9 GB | 26 GB |
| Models loaded, 30 s, 2 takes, three times | 98 s, 104 s, 139 s | 24.9 → 28.4, 26.5 → 30.3, 28.0 → 33.4 GB | 24, 23, 18 GB |
| First song after another start, 10 s, instrumental; the engine loaded for 307 s | 420 s | 11.2 → 30.7 GB | 20 GB |
| Regenerate 12 s of a 30 s song | 113 s | 30.9 → 34.4 GB | 18 GB |
| Extend 30 s by 15 s, engine just started | stopped after 5 min | 9.8 → 35.8 GB | 17 GB |
| Extend 10 s by 15 s, turbo loaded before | stopped after 90 s | 27.8 → 35.6 GB | 15 GB |
| Extend 10 s by 15 s, engine just started, `ACESTEP_MLX_VAE_FP16=1` (not our default) | 374 s, 25.000 s of sound | 10.7 → 34.0 GB | 17 GB |
| First song with **4B**, 30 s | failed at 301 s: the 5-minute limit, §2 | 12.4 → 32.0 GB | 19 GB |
| The same after that was fixed | stopped after 7 min at "Decoding audio" | 12.7 → 36.2 GB | 15 GB |
| Parts of a 30 s song (Demucs, CPU) | 32 s | 29.8 GB | 22 GB |
| Notes of the whole song, of the voice (Basic Pitch, CPU) | 37 s, 7 s | 29.2 GB | 22 GB |
| Timing the lyrics of a 30 s song, with the 145 MB Whisper download | 32 s | 28.2 → 29.2 GB | 22 GB |

"Stopped" means by our own guard, which ended the engine when the startup disk had less than 16 GB free (18 GB in the first case). It was not a crash. Free space came back within about a minute of `wavesmith stop`.

Later runs the same day, by a second person:

- One 30 s song took free space on the startup disk from 43 to 13 GB and finished. Another had gone from 39 to 10 GB at "Decoding audio" when a guard stopped it; it did not finish. The limits in `lib/setup/room-limits.ts` come from these and from the table above.
- Two 30 s takes with the models loaded and default settings took 86 and 92 s when the Mac was quieter. One run with `ACESTEP_MLX_VAE_CHUNK=192`, which is not our default, took 66 s; its memory peak was the same. Under more pressure other pairs took 168 and 204 s.
- With the models loaded and default settings, two 30 s takes took 3, 3 and 6 GB more of the startup disk (free space 27 → 24, 26 → 23 and 24 → 18 GB), and finished. One pair that began with 17 GB free went below 12 GB and was stopped by a guard. The most seen was 10 GB (155 → 145), in the run with `ACESTEP_MLX_VAE_CHUNK=192`, which is not our default. So Wavesmith warns below 20 GB: 17 was not enough and 24 was, and 20 between them is our choice.
- The stage "loading the models" stood for 195 to 302 s. After later starts the engine answered in 8 to 59 s.
- **Extend 30 s by 15 s with default settings finished** right after a start, when the startup disk had 168 GB free: 434 s in all, 45.000 s of sound. Swap 10.6 → 37.1 GB, free space 168 → 143 GB.

The engine does not unload turbo first: it keeps both models until base is ready (`mlx_dit_init.py`). Swap rose by 8 GB while the base model loaded.

**No cancel.** v0.1.8 has no route that gives up a task or a load. Wavesmith stops a local job only while it waits or while models load. The load then goes on, and the next job waits for it. After a stopped "Make it longer" that took 9.5 and 10.3 minutes in two runs on this Mac, right after a start: the base set loaded to the end, then the usual set. In the second run the next song, of 10 s, was finished 12.3 minutes after it was asked for. Swap reached 38 GB. The disk is slow, so these are upper figures. `wavesmith stop`, then `wavesmith start` ends the leftover load.

**A local writer.** `granite3.3:8b` in Ollama wrote lyrics for Wavesmith on this Mac, in one run whose time is not on record. The engine was running, just started, and had not loaded its models. With the models loaded it was not tried, and neither were larger models.

The aligner always answers. For words it did not hear it returns times of no length: 28 of 40 words in the 30 s song, and all 40 for a 10 s piano piece (both answers are in `tests/fixtures/aligner-answers.json`). In two full songs (28 lines, about 174 s) it placed most lines well and piled up a few. So Wavesmith judges by line: a line counts as heard when more than half of its words have a length. Heard lines were 22 of 28 (one song, whole mix), 20 of 28 (its voice track), 18 of 28 (another song), 1 of 6 (the 30 s song) and 0 of 6 (the piano piece). With at least half of the lines heard, those are kept, and the others are estimated between their neighbours and marked. With fewer, the answer is refused. Nothing was seen between 1 of 6 and 18 of 28, so half is our choice.

A 30 s song does not hold six lines. In the best takes a recogniser found two or three of them: the first began at 9 to 12 s and the second ended at about 20 s. Nobody has listened to check.

## 10. Open items deferred to later milestones

- ~~`wav` bit depth~~ → **verified: 16-bit PCM 48 kHz stereo** (ffprobe, M0). `wav` is the master + download format; mp3 derived via our ffmpeg.
- Reference-audio upload (multipart `ref_audio`) exists at the REST layer (source-verified) — UI exposure deferred per spec §9.2; not live-tested in M0.
- Batch semantics chosen: **one engine call with `batch_size=N`** per forge (N=1–4), not N serial calls — single queue slot, per-take seeds, one `variation_group_id`.
- M0 gate evidence: `data/m0-evidence/` — `take_0.wav`/`take_1.wav` (synthwave, batch-2 distinct takes), `explicit_test.wav` (lyrics passthrough), `orchestral_180s.wav` (long render). Gitignored; listen to confirm vocal content.

## 11. Repaint, extend, and the base model (2026-11-10)

Pinned v0.1.8 `GenerateMusicRequest` accepts `task_type=repaint` with `src_audio` (multipart), `repainting_start`, `repainting_end`, and `chunk_mask_mode=explicit`. Turbo's supported tasks are `text2music | repaint | cover | cover-nofsq`. **`complete` needs pure `acestep-v15-base`** (CFG, 50 steps). Per-request `model` only selects a DiT that is already loaded; an unknown name **silently falls back to the primary**.

`complete` is not a masked repaint. In `padding_utils.py` it is in the "other tasks" branch: the uploaded waveform is **not** padded, and repaint coordinates are discarded. `generate_music.py` locks duration to the source for cover/repaint/lego/extract, but **not** for complete — and the latent length still follows the uploaded audio (or LM audio codes, if `thinking` is on). Codes would replace the source. Wavesmith therefore:

- Regenerates a section with turbo `task_type=repaint`, caption CoT off, batch size 1, library file as `src_audio`.
- Extends with `task_type=complete` on `acestep-v15-base`, `thinking=false`, `inference_steps=50`, `guidance_scale=7`, instruction `Complete the input track:`. Before the upload, ffmpeg appends the requested seconds of silence so the file is already the target length. `audio_duration` is that target.
- After the file is saved, a non-mock job checks duration with ffprobe (falling back to the engine's reported duration). If it did not grow, the new files are deleted and the job fails.
- Does not implement vocal-only replacement. `cover` restyles a whole mix. `complete` in the upstream tutorial is "add accompaniment to a single track"; time extension in that tutorial is repaint outpainting. On this pin, turbo repaint's duration is locked back to the unpadded source before padding is applied, and the previous pass could not rely on it to grow. Base `complete` plus an explicit tail is the path that both uses the base-only task and can come back longer.

**Memory:** base and turbo are each ~4.7 GB. Slot 2 (`ACESTEP_CONFIG_PATH2`) would keep both resident beside the 1.7B LM. `scripts/dev.sh` does not set it. Extend calls `POST /v1/init` with `{model, slot: 1, init_llm: true, lm_model_path}` which **replaces** the slot-1 DiT, then the same call with `acestep-v15-turbo` restores the fast path (including when the extend fails). Cost: the next forge pays a turbo reload. Peak weight RAM stays one DiT. `setup.sh` downloads base with `uv run acestep-download -m acestep-v15-base`. If that directory has no weight file, the extend route and the queue refuse the job and say how to install it. The engine is not asked to download weights mid-click.

Section boundaries are not in the REST response (§7). Stored alignments override tag estimates.
