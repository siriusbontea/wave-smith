# Linux / CUDA — the engine is UNTESTED

> **The music engine has not been run on Linux or on NVIDIA hardware.** What
> has been verified on Linux is listed below. Do not present the rest as tested.

## What has been verified

In a clean Ubuntu 24.04 container (arm64, no GPU), 2026-12-22:

- `install.sh --demo` from a bare system: it stops with a clear message when
  `curl` or `git` is missing, fetches its own Node 22 (checked against the
  SHA-256 that nodejs.org publishes) and pnpm, installs the app, builds it, and
  adds the `wavesmith` command;
- `wavesmith` starts the app, the health check answers, the guide page loads,
  and a song is made in demo mode;
- running the installer a second time is safe.

That covers the app, the installer and the scripts. It does **not** cover the
engine, stem separation or MIDI export on Linux.

## What the installer does on Linux for the engine (not run)

`scripts/setup.sh` follows the same steps as on macOS: clone ACE-Step 1.5 at
the pinned tag (`docs/ENGINE_NOTES.md`), `uv sync`, download the model files
with `acestep-download`, and start it with `uv run acestep-api --host 127.0.0.1
--port 8001`. The Apple-only setting (`ACESTEP_LM_BACKEND=mlx`) is applied only
on Apple Silicon; elsewhere the engine chooses its own backend for the hardware
it finds. The engine's `pyproject.toml` lists Linux x86_64 and aarch64 with
CUDA builds of PyTorch.

Unknowns, because no NVIDIA machine was available:

- whether `uv sync` resolves cleanly against your driver and CUDA versions;
- generation speed and memory use — there are no Linux numbers in this repo;
- the setup screen's graphics-memory reading: before the engine is installed
  it asks `nvidia-smi` (unit-tested against hand-written sample lines only);
  afterwards it asks the engine's own hardware check, which is verified on
  Apple Silicon and has never run on a real NVIDIA card.

## You need

- NVIDIA drivers and CUDA for usable speed; CPU-only is not documented here;
- `ffmpeg` from your package manager (the installer tells you the command; it
  never uses `sudo` itself);
- about 20 GB free.

## Try it

```bash
curl -fsSL https://raw.githubusercontent.com/siriusbontea/wave-smith/main/install.sh | bash
wavesmith
```

To look around first without the engine, add `-s -- --demo` after `bash`.

## GPU in Docker

No docker-compose is provided in this repo; GPU containers could not be
verified. Upstream ships its own Docker assets, and `nvidia-container-toolkit`
is typically required for GPU passthrough.

## When it works

Please open a PR with measured generation times and exact versions, and record
any engine differences in `docs/DECISIONS.md`. Marketing numbers are not
accepted in the README.
