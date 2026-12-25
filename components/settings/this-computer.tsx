/**
 * components/settings/this-computer.tsx — two parts of Settings for the person
 * at the computer (a phone does not see them):
 *
 *   ThisComputer   Engine → chip, memory, what the music engine can run here,
 *                  and the choice and download of its planning model.
 *   WritingModel   Lyrics LLM → the same for the optional writer in Ollama.
 *
 * What the engine itself answered and what is only an estimate look different.
 */
"use client";

import { useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Out } from "@/components/settings/other-service";
import { useSystem, useSystemChange } from "@/lib/client/system";
import {
  type DownloadView,
  formatGb,
  howToGetStandard,
  howToRepairStandard,
  LARGER_WARNING,
  MEMORY_FIGURES,
  planningLabel,
  type PlanningModelView,
  type SystemReport,
  WRITER_MODELS,
} from "@/lib/setup/recommend";

type Change = ReturnType<typeof useSystemChange>;

export function ThisComputer({ hosted }: { hosted: string | null }) {
  const { data, isError, refetch } = useSystem();
  const change = useSystemChange();
  const section = useRef<HTMLDivElement>(null);
  // Settings loads after the page, too late for the browser's own jump to #this-computer.
  useEffect(() => {
    if (window.location.hash === "#this-computer") section.current?.scrollIntoView();
  }, []);

  return (
    <div ref={section} id="this-computer" className="mt-6 scroll-mt-20 border-t pt-4" data-testid="this-computer">
      <h3 className="font-medium">This computer</h3>
      {data ? (
        <Computer data={data} change={change} hosted={hosted} />
      ) : isError ? (
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm" role="status">
          Couldn&apos;t check this computer.
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground" role="status">
          Checking this computer. The first time can take a while.
        </p>
      )}
    </div>
  );
}

function Computer({ data, change, hosted }: { data: SystemReport; change: Change; hosted: string | null }) {
  const { engine, planning } = data;
  const estimate = engine.source === "estimate";
  return (
    <>
      <dl className="mt-3 grid gap-2 text-sm">
        <Fact name="Chip">{data.chip}</Fact>
        <Fact name="Memory">{Math.round(data.memoryGb)} GB</Fact>
        {data.gpu.kind === "apple" ? null : <Fact name="Graphics card">{data.gpu.name}</Fact>}
        <Fact name="Memory for models">
          {estimate
            ? engine.usableGb > 0
              ? `about ${engine.usableGb.toFixed(1)} GB (estimate)`
              : "unknown"
            : `${engine.usableGb.toFixed(1)} GB, checked by the music engine`}
        </Fact>
      </dl>

      <p className="mt-2 text-xs text-muted-foreground" data-testid="memory-figures">
        {MEMORY_FIGURES}
      </p>

      <div className="mt-4 grid gap-1 text-sm" data-testid="planning-advice" data-source={engine.source}>
        <p className="font-medium">
          {engine.noneSuggested
            ? `No planning model is suggested. The lightest is ${planningLabel(engine.recommended)}.`
            : engine.suggested
              ? `Suggested planning model: ${planningLabel(engine.suggested)}`
              : `Wavesmith suggests no planning model here. The music engine suggests ${planningLabel(engine.recommended)}.`}
          {estimate ? (
            <span className="ml-2 rounded-full border border-amber-500/50 bg-amber-500/10 px-2 py-0.5 text-xs">
              Estimate
            </span>
          ) : null}
        </p>
        <p className="text-muted-foreground">{engine.reason}</p>
        {estimate ? (
          <p className="text-muted-foreground">
            {data.demo
              ? "Demo mode did not look at the music engine, Ollama or the disk."
              : engine.checkFailed
                ? "The music engine could not check this computer just now, so this is an estimate."
                : "This is an estimate. Once the music engine is installed it checks this computer itself, and its answer can differ."}
          </p>
        ) : null}
      </div>

      <h4 className="mt-5 text-sm font-medium">Planning model</h4>
      <p className="mt-1 text-sm text-muted-foreground">
        It reads your description before any sound is made, and writes the lyrics when the Lyrics box is empty.
        {hosted ? ` ${hosted} makes new songs now and does not use it.` : ""}
      </p>
      <ul className="mt-3 grid gap-2">
        {planning.models.map((model) => (
          <PlanningRow key={model.name} model={model} data={data} change={change} />
        ))}
      </ul>

      <div className="mt-3 grid gap-1 text-sm" role="status" data-testid="planning-status">
        {engine.installed && (planning.next.stop ?? planning.next.note) ? (
          <p className="text-destructive">{planning.next.stop ?? planning.next.note}</p>
        ) : null}
        {planning.next.fromEngine ? (
          <p>The music engine that answers keeps its files somewhere else, so its own list of models is used.</p>
        ) : null}
        <p>
          {engine.inUse} {data.demo ? null : <Next loaded={engine.loaded} next={planning.next.model} installed={engine.installed} />}
        </p>
      </div>
      <p className="mt-3 text-xs text-muted-foreground">
        Speed, knowledge and memory are described by the makers of the music engine, not measured on this computer.
        Models come from Hugging Face, or from ModelScope if that fails. No account is needed.
      </p>
    </>
  );
}

function Next({ loaded, next, installed }: { loaded: string | null; next: string | null; installed: boolean }) {
  if (next === null) return null;
  const name = planningLabel(next);
  if (!installed) return <>Once it is installed, it will load {name}.</>;
  if (loaded === null) return <>The next load uses {name}.</>;
  if (loaded === next) return null;
  return (
    <>
      {name} takes over the next time the music engine loads its models: after you stop and start Wavesmith, or when you
      make a song longer.
    </>
  );
}

/** Both questions name the size, and what it costs to get the model after all. */
function removeQuestion(model: PlanningModelView): string {
  return `Remove the unfinished files of ${model.label}? This deletes ${formatGb(model.bytesOnDisk)}. To get this model later, all ${formatGb(model.downloadBytes)} have to be downloaded again.`;
}

function cancelQuestion({ kind, label, completedBytes, totalBytes }: DownloadView): string {
  const later =
    kind === "writer"
      ? "Ollama keeps what has arrived. To get this model later, download again; Ollama goes on from there."
      : "What has arrived stays on the disk. To get this model later, download again: complete files are kept, but a file that is cut off may start from zero.";
  return `Cancel the download of ${label}? ${formatGb(Math.min(completedBytes, totalBytes))} of ${formatGb(totalBytes)} has arrived. ${later}`;
}

function PlanningRow({ model, data, change }: { model: PlanningModelView; data: SystemReport; change: Change }) {
  const download = data.download?.kind === "planning" && data.download.model === model.name ? data.download : null;
  const running = download?.state === "running";
  const body = { planningModel: model.name };
  const blocked = change.isPending || data.setupRunning || data.download?.state === "running";
  const chosen = data.planning.next.model === model.name;

  let status: string;
  if (model.state === "unknown") status = "";
  else if (model.state === "ready") status = "On this computer.";
  else if (model.state === "partial" && !running) {
    status = model.separate
      ? `Unfinished: ${formatGb(model.bytesOnDisk)} of files on the disk.`
      : `Some of its files are missing or cut short. ${howToRepairStandard(data.setupCommand)}`;
  } else if (!model.separate) status = `Not on this computer. ${howToGetStandard(data.setupCommand)}`;
  else if (!data.engine.installed) status = "Can be downloaded once the music engine is installed.";
  else status = running ? "" : "Not on this computer.";

  const larger = !model.larger || model.state !== "ready" ? null : chosen ? `Selected, but ${LARGER_WARNING}` : `This model is ${LARGER_WARNING}`;
  const downloadable = model.separate && (model.state === "missing" || model.state === "partial");
  const canDownload =
    data.engine.installed && downloadable && !running && !model.downloadRefusal;
  return (
    <ModelRow
      testId={`planning-${model.name}`}
      label={model.label}
      suggested={data.engine.suggested === model.name}
      facts={`${formatGb(model.downloadBytes)} download, about ${model.memoryGb} GB of memory`}
      note={model.note}
      status={[status, model.untried, larger, downloadable && !running ? model.downloadRefusal : null, data.setupRunning && canDownload ? "Setup is running, so downloads have to wait." : null]}
      download={download}
      onCancel={() => change.mutate({ download: { action: "cancel" } })}
      cancelling={change.isPending}
    >
      {chosen ? <span className="text-sm font-medium">Selected</span> : null}
      {!chosen && model.state === "ready" ? (
        <Button variant="outline" size="sm" disabled={change.isPending} onClick={() => change.mutate({ choose: body })}>
          Use {model.label}
        </Button>
      ) : null}
      {canDownload ? (
        <Button
          variant="outline"
          size="sm"
          disabled={blocked}
          onClick={() => change.mutate({ download: { action: "start", ...body } })}
        >
          {model.state === "partial" ? "Download again" : "Download"}
        </Button>
      ) : null}
      {model.state === "partial" && model.separate && !running ? (
        <Button
          variant="ghost"
          size="sm"
          disabled={blocked}
          onClick={() => {
            if (window.confirm(removeQuestion(model))) change.mutate({ download: { action: "remove", ...body } });
          }}
        >
          Remove files ({formatGb(model.bytesOnDisk)})
        </Button>
      ) : null}
    </ModelRow>
  );
}

export function WritingModel() {
  const { data } = useSystem();
  const change = useSystemChange();
  if (!data || data.demo) return null;
  const { writer } = data;
  if (writer.ollama === "absent") {
    return (
      <p className="mt-2 text-sm text-muted-foreground" data-testid="writing-model">
        Optional. Ollama is a separate program that runs writing models on this computer. Songs are made without it.{" "}
        <Out href="https://ollama.com/download">Get Ollama</Out>
      </p>
    );
  }
  if (writer.ollama !== "running") {
    return (
      <p className="mt-2 text-sm text-muted-foreground" data-testid="writing-model">
        Ollama is installed but did not answer. Open it to choose or download a writing model.
      </p>
    );
  }

  const has = (tag: string) => writer.installed.some((m) => m.name === tag);
  const names = writer.installed.map((m) => m.name);
  // "qwen3" in .env means Ollama's "qwen3:latest".
  const current = !has(writer.chosen) && has(`${writer.chosen}:latest`) ? `${writer.chosen}:latest` : writer.chosen;
  const blocked = change.isPending || data.setupRunning || data.download?.state === "running";
  return (
    <div className="mt-4 grid gap-4" data-testid="writing-model">
      <div className="grid gap-1.5">
        <Label htmlFor="writer-model">Writing model</Label>
        <Select value={current} onValueChange={(name) => change.mutate({ choose: { writerModel: name } })}>
          <SelectTrigger id="writer-model" className="w-full max-w-sm">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {has(current) ? null : (
              <SelectItem value={current} disabled>
                {current} (not downloaded)
              </SelectItem>
            )}
            {names.map((name) => (
              <SelectItem key={name} value={name}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground">
          {names.length > 0 ? "These are the writing models Ollama has on this computer." : "Ollama has no writing model yet."}
        </p>
      </div>
      <div className="grid gap-1 text-sm" data-testid="writer-advice">
        <p className="font-medium">
          {writer.advice.fits
            ? `Largest that fits by size: ${writer.advice.model.label}`
            : `The smallest to download: ${writer.advice.model.label}`}
        </p>
        <p className="text-muted-foreground">{writer.advice.reason}</p>
      </div>
      <ul className="grid gap-2">
        {WRITER_MODELS.map((model) => {
          const download = data.download?.kind === "writer" && data.download.model === model.tag ? data.download : null;
          const here = has(model.tag);
          return (
            <ModelRow
              key={model.tag}
              testId={`writer-${model.tag}`}
              label={model.label}
              suggested={false}
              facts={`${formatGb(model.downloadBytes)} download`}
              note={null}
              status={[
                here ? "On this computer." : download?.state === "running" ? "" : "Not on this computer.",
                data.setupRunning && !here ? "Setup is running, so downloads have to wait." : null,
              ]}
              download={download}
              onCancel={() => change.mutate({ download: { action: "cancel" } })}
              cancelling={change.isPending}
            >
              {here && current === model.tag ? <span className="text-sm font-medium">Selected</span> : null}
              {here && current !== model.tag ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={change.isPending}
                  onClick={() => change.mutate({ choose: { writerModel: model.tag } })}
                >
                  Use {model.label}
                </Button>
              ) : null}
              {!here && download?.state !== "running" ? (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={blocked}
                  onClick={() => change.mutate({ download: { action: "start", writerModel: model.tag } })}
                >
                  Download
                </Button>
              ) : null}
            </ModelRow>
          );
        })}
      </ul>
      <p className="text-xs text-muted-foreground">
        Ollama downloads these from its own library. Wavesmith suggests none of the four: only their sizes were looked up,
        and we did not try them.
      </p>
    </div>
  );
}

function Fact({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted-foreground">{name}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  );
}

function ModelRow({
  testId,
  label,
  suggested,
  facts,
  note,
  status,
  download,
  onCancel,
  cancelling,
  children,
}: {
  testId: string;
  label: string;
  suggested: boolean;
  facts: string;
  note: string | null;
  status: Array<string | null | false>;
  download: DownloadView | null;
  onCancel: () => void;
  cancelling: boolean;
  children: React.ReactNode;
}) {
  return (
    <li className="grid gap-2 rounded-lg border p-3 text-sm" data-testid={testId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">
          {label}
          {suggested ? <span className="ml-2 text-xs font-normal text-muted-foreground">Suggested</span> : null}
        </span>
        <span className="flex flex-wrap items-center gap-2">{children}</span>
      </div>
      <p className="text-muted-foreground">
        {note ? `${note} ` : ""}
        {facts}. {status.filter(Boolean).join(" ")}
      </p>
      {download?.state === "running" ? <Progress download={download} onCancel={onCancel} cancelling={cancelling} /> : null}
      {download && download.state !== "running" && download.message ? (
        <p className={download.state === "failed" ? "text-destructive" : "text-muted-foreground"} role="status">
          {download.message}
        </p>
      ) : null}
    </li>
  );
}

function Progress({
  download,
  onCancel,
  cancelling,
}: {
  download: DownloadView;
  onCancel: () => void;
  cancelling: boolean;
}) {
  const { completedBytes, totalBytes, label } = download;
  // The last step checks the files, so 100 is only said by "On this computer".
  const percent = Math.min(99, Math.floor((completedBytes / totalBytes) * 100));
  return (
    <div className="grid gap-1.5" data-testid="download-progress">
      <div className="flex items-center justify-between gap-3">
        <span>
          Downloading: {formatGb(Math.min(completedBytes, totalBytes))} of {formatGb(totalBytes)}
        </span>
        <Button
          variant="ghost"
          size="sm"
          disabled={cancelling}
          onClick={() => {
            if (window.confirm(cancelQuestion(download))) onCancel();
          }}
        >
          Cancel
        </Button>
      </div>
      <div
        role="progressbar"
        aria-label={`Downloading ${label}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-2 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
      </div>
      <p className="text-xs text-muted-foreground">
        You can keep using Wavesmith. Stopping Wavesmith ends the download.
      </p>
    </div>
  );
}
