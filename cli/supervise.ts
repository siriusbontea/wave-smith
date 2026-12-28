/**
 * cli/supervise.ts — the background process wavesmith start leaves behind.
 * The app and the engine bind 127.0.0.1. A second start sees the pid file.
 */

import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { engineIsInstalled } from "./engine-installed.ts";
import { childEnv, readEnvFiles } from "./envfile.ts";
import { readProcessIdentity } from "./identity.ts";
import { dropKeptBuild } from "./kept-build.ts";
import { lockDir, releaseLock } from "./lock.ts";
import { portFrom, serializePid } from "./pid.ts";
import { repoRoot, stateDirectory } from "./paths.ts";

/** MLX is Apple's. Elsewhere the engine picks its own planning backend, or takes the one in .env. */
export function engineEnvironment(env: Record<string, string>, platform: string): Record<string, string> {
  const engineEnv = { ...env };
  delete engineEnv.VIRTUAL_ENV;
  if (platform === "darwin") engineEnv.ACESTEP_LM_BACKEND ||= "mlx";
  engineEnv.ACESTEP_LM_MODEL_PATH =
    engineEnv.ENGINE_INIT_LM_MODEL || engineEnv.ACESTEP_LM_MODEL_PATH || "acestep-5Hz-lm-1.7B";
  engineEnv.TOKENIZERS_PARALLELISM = "false";
  return engineEnv;
}

export async function supervise(options: { noOpen: boolean }): Promise<number> {
  const root = repoRoot(import.meta.url, process.env);
  const stateDir = stateDirectory({
    env: process.env,
    home: process.env.HOME || process.env.USERPROFILE || root,
    platform: process.platform,
  });
  fs.mkdirSync(stateDir, { recursive: true });
  const port = portFrom(process.env);
  const env = childEnv(readEnvFiles(root, readText), process.env);
  env.PORT = String(port);
  env.HOSTNAME = "127.0.0.1";

  const children: ChildProcess[] = [];
  let shuttingDown = false;
  const pidFile = path.join(stateDir, "wavesmith.pid");
  const self = readProcessIdentity(process.pid);
  const startedAt = self?.startedAt ?? "";
  if (!startedAt) {
    process.stderr.write("Wavesmith could not record its process start time. wavesmith stop may not recognize this copy.\n");
  }

  const writePid = (enginePid: number | null, appPid: number | null) => {
    const engine = enginePid ? readProcessIdentity(enginePid) : null;
    const app = appPid ? readProcessIdentity(appPid) : null;
    fs.writeFileSync(
      pidFile,
      serializePid({
        supervisorPid: process.pid,
        enginePid,
        appPid,
        port,
        startedAt,
        engineStartedAt: engine?.startedAt ?? null,
        appStartedAt: app?.startedAt ?? null,
      }),
    );
  };

  // The parent holds the lock for a background start. Foreground is the parent, so it lets go once the port is up.
  // Once: later the lock may belong to the start that ends this copy.
  let holdsLock = process.env.WAVESMITH_DAEMON !== "1";
  const releaseOwnedLock = () => {
    if (!holdsLock) return;
    holdsLock = false;
    releaseLock(lockDir(stateDir));
  };

  const shutdown = (code: number) => {
    if (shuttingDown) return;
    shuttingDown = true;
    releaseOwnedLock();
    for (const child of children) {
      if (!child.pid) continue;
      try {
        process.kill(-child.pid, "SIGTERM");
      } catch {
        try {
          process.kill(child.pid, "SIGTERM");
        } catch {
          // Already gone.
        }
      }
    }
    try {
      fs.rmSync(pidFile, { force: true });
    } catch {
      // The stop command may have removed it.
    }
    process.exit(code);
  };

  process.on("SIGTERM", () => shutdown(0));
  process.on("SIGINT", () => shutdown(0));
  writePid(null, null);
  process.stdout.write(`Wavesmith app → http://127.0.0.1:${port}\n`);

  const engineDir = path.resolve(root, env.ENGINE_DIR || "engine/ACE-Step-1.5");
  const skipEngine =
    process.env.WAVESMITH_SKIP_ENGINE === "1" || env.MOCK_ENGINE === "1" || !engineIsInstalled(engineDir);
  let enginePid: number | null = null;
  if (!skipEngine) {
    const engine: ChildProcess = spawn("uv", ["run", "acestep-api", "--host", "127.0.0.1", "--port", "8001"], {
      cwd: engineDir,
      env: engineEnvironment(env, process.platform) as NodeJS.ProcessEnv,
      detached: true,
      stdio: "inherit",
    });
    children.push(engine);
    enginePid = engine.pid ?? null;
    process.stdout.write("Wavesmith engine → http://127.0.0.1:8001\n");
  }

  const app: ChildProcess = spawn(
    "pnpm",
    ["exec", "next", "start", "--hostname", "127.0.0.1", "--port", String(port)],
    {
      cwd: root,
      // It reads the settings files itself. Read twice, a value with a $ in it would change.
      env: {
        ...process.env,
        PORT: env.PORT,
        HOSTNAME: env.HOSTNAME,
        // An update that the app starts leaves out what was added after this, such as the values of .env.
        // It also tells the app that it was opened by this command (lib/update).
        WAVESMITH_STARTED_WITH: Object.keys(process.env).join(","),
        // So that the app can tell an engine that is not up yet from one that is not running.
        ...(enginePid ? { WAVESMITH_ENGINE_PID: String(enginePid) } : {}),
      },
      detached: true,
      stdio: "inherit",
    },
  );
  children.push(app);
  writePid(enginePid, app.pid ?? null);
  app.on("exit", () => {
    if (!shuttingDown) shutdown(1);
  });

  const ready = await waitFor(`http://127.0.0.1:${port}/api/health`, 120_000);
  releaseOwnedLock();
  // It answers, so the build that an update set aside is not needed any more.
  if (ready) dropKeptBuild(root);
  const open = !options.noOpen && process.env.WAVESMITH_NO_OPEN !== "1";
  if (ready && open) openBrowser(`http://127.0.0.1:${port}`);
  if (!ready) process.stdout.write("Wavesmith has not answered /api/health yet. It is still starting.\n");
  await new Promise(() => {
    // Stay up until stop sends SIGTERM.
  });
  return 0;
}

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

export async function waitFor(url: string, budgetMs: number): Promise<boolean> {
  const deadline = Date.now() + budgetMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
      if (response.ok) return true;
    } catch {
      // Not up yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return false;
}

function openBrowser(url: string): void {
  const command = process.platform === "darwin" ? "open" : "xdg-open";
  const child = spawn(command, [url], { detached: true, stdio: "ignore" });
  child.on("error", () => {
    // No desktop session. The URL is already on stdout.
  });
  child.unref();
}
