/**
 * lib/engine/planning-model.ts — which planning model the engine is asked to load.
 *
 * The choice from Settings, else ENGINE_INIT_LM_MODEL. A name that is not whole on
 * disk is never sent: the engine would start a download of several GB in the middle
 * of loading (docs/ENGINE_NOTES.md §2a). The rule is decidePlanningLoad().
 */
import fs from "node:fs";
import { env } from "@/lib/env";
import { getSetting, setSetting } from "@/lib/settings/queries";
import { engineFindsStandard, modelReady, noEngineModelsHere } from "@/lib/setup/model-files";
import {
  decidePlanningLoad,
  isPlanningModel,
  planningLabel,
  type PlanningLoad,
  type PlanningModelName,
} from "@/lib/setup/recommend";
import { setupCommand } from "@/lib/setup/setup-command";
import { readSetupStatus } from "@/lib/setup/status";
import { listEnginePlanningModels } from "./acestep";
import { enginePath } from "./paths";

const CHOICE = "planning_model";
const SETUP_RUNS = "Setup is still getting the music engine's files. Try again after setup has finished.";

export function getPlanningChoice(): PlanningModelName | null {
  const stored = getSetting(CHOICE);
  return isPlanningModel(stored) ? stored : null;
}

export function setPlanningChoice(name: PlanningModelName): void {
  setSetting(CHOICE, name);
}

/** What the engine will be asked to load, and what the person should know about it. */
export async function planningLoad(): Promise<PlanningLoad> {
  const choice = getPlanningChoice();
  const fallback = env.ENGINE_INIT_LM_MODEL;
  const asSet = { model: fallback, note: null, stop: null };
  // Set by hand: it may be a path or another kind of file, so it is not judged.
  if (!choice && env.initLmModelIsSet) return asSet;
  // No engine folder: the engine runs where the app cannot look at its files.
  if (!fs.existsSync(/*turbopackIgnore: true*/ enginePath())) return asSet;
  const command = setupCommand();
  const load = decidePlanningLoad({
    choice,
    fallback,
    whole: (name) => (env.initLmModelIsSet && name === fallback) || (isPlanningModel(name) && modelReady(name)),
    standardThere: engineFindsStandard(),
    command,
  });
  if (!load.stop) return load;
  if (readSetupStatus(env.dataDir).running) return { ...load, stop: SETUP_RUNS };
  if (noEngineModelsHere()) {
    // An engine installed elsewhere answers at ENGINE_URL: it knows its own files.
    const engine = await listEnginePlanningModels();
    if (engine && (engine.loaded || engine.names.length > 0)) {
      const own = decidePlanningLoad({
        choice,
        fallback: engine.loaded ?? fallback,
        whole: (name) => engine.names.includes(name),
        standardThere: engine.loaded !== null || engine.names.includes("acestep-5Hz-lm-1.7B"),
        command,
      });
      if (own.model !== null) {
        const note =
          choice && own.model !== choice
            ? `The music engine does not have ${planningLabel(choice)}, so ${planningLabel(own.model)} is used instead.`
            : null;
        return { ...own, note, fromEngine: true };
      }
    }
  }
  return load;
}

/** The name for /v1/init. Throws the plain reason when nothing may be sent. */
export async function planningModelToLoad(): Promise<string> {
  const { model, stop } = await planningLoad();
  if (model === null) throw new Error(stop ?? "No planning model is on this computer.");
  return model;
}
