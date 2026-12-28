/**
 * components/settings/updates.tsx — the Updates card in Settings, for the person at the computer.
 *
 * Which version runs, one button that asks for a newer one, one that installs it, and how that
 * went. The server and the `wavesmith` command decide (lib/update/service.ts, cli/update.ts); this
 * shows it. While the update has stopped the app nobody answers, so the card goes on by what it
 * keeps in the browser (lib/client/update.ts), and asks until Wavesmith is back.
 */
"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Details } from "@/components/details";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  checkForUpdates,
  isNews,
  lastSeenUpdate,
  loadAgainFor,
  markUpdateSeen,
  setUpdatingSince,
  setWaitedSince,
  startUpdate,
  UPDATE_KEY,
  UpdateRefused,
  useUpdateView,
  useUpdatingSince,
  waitedSince,
} from "@/lib/client/update";
import { formatTime } from "@/lib/format";
import type { UpdateView } from "@/lib/update/view";
import { answerWords, BLOCKED, refusalWords, sentence, type Said } from "@/lib/update/words";

/**
 * After this the page says that it takes longer than usual, and goes on asking.
 * Measured on 2026-12-28 from an external disk: an update took from 23 seconds to about 10 minutes
 * when no package had changed, and a whole installation 15.5 minutes, which is what an update that
 * replaces every package comes close to.
 */
const LONG_MS = 20 * 60 * 1000;
/** Without a sign of the update for this long, it did not begin. The server waits 30 seconds for one. */
const NOTHING_MS = 45 * 1000;

const STEPS: Record<NonNullable<NonNullable<UpdateView["running"]>["step"]>, string> = {
  download: "Getting the new version.",
  packages: "Installing its parts.",
  library: "Preparing the song library.",
  build: "Building the new version.",
  start: "Starting the new version.",
  "menu-bar": "Building the menu bar app.",
  "going-back": "It did not work. Putting the version from before back.",
};

function day(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}

function moment(ms: number): string {
  return new Date(ms).toLocaleString(undefined, { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

const asksFor = (place: UpdateView["place"]) => place?.name ?? "the place this copy was installed from";

export function Updates({ saveDaily }: { saveDaily: (on: boolean) => Promise<unknown> }) {
  const since = useUpdatingSince();
  const { data, dataUpdatedAt, isError, refetch } = useUpdateView(since !== null);
  const card = useRef<HTMLElement>(null);
  // Settings loads after the page, too late for the browser's own jump to #updates.
  useEffect(() => {
    if (window.location.hash === "#updates") card.current?.scrollIntoView();
  }, []);

  return (
    <section ref={card} id="updates" className="scroll-mt-20 rounded-xl border bg-card p-4" data-testid="updates">
      <h2 className="font-medium">Updates</h2>
      {data ? (
        <Card data={data} now={dataUpdatedAt} away={isError} since={since} saveDaily={saveDaily} />
      ) : since !== null ? (
        <Progress since={since} step={null} away />
      ) : isError ? (
        <div className="mt-2 flex flex-wrap items-center gap-3 text-sm" role="status">
          Couldn&apos;t look up the version.
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      ) : (
        <p className="mt-1 text-sm text-muted-foreground" role="status">
          Loading…
        </p>
      )}
    </section>
  );
}

function Card({ data, now, away, since, saveDaily }: { data: UpdateView; now: number; away: boolean; since: number | null; saveDaily: (on: boolean) => Promise<unknown> }) {
  const queryClient = useQueryClient();
  const [openedAt] = useState(() => Date.now());
  const [seenBefore] = useState(lastSeenUpdate);
  const [waited] = useState(waitedSince);
  const [closed, setClosed] = useState(0);
  /** The page is about to be loaded again, and shows the outcome then. */
  const leaving = useRef(false);
  const [asking, setAsking] = useState(false);
  const [notBegun, setNotBegun] = useState(false);
  /** The click that was refused, from and to when. The command wrote that down too, and it is said below the button. */
  const [refused, setRefused] = useState({ from: 0, to: 0 });
  const { outcome, running } = data;
  /** An update is known by its start. */
  const which = outcome ? Date.parse(outcome.startedAt) : 0;
  const endedAt = outcome ? Date.parse(outcome.finishedAt ?? outcome.startedAt) : 0;
  const runningSince = running?.startedAt ? Date.parse(running.startedAt) : null;

  // From here on what the server says counts. Without an answer, the last one is old.
  useEffect(() => {
    if (away || leaving.current) return;
    if (running) {
      if (since === null && runningSince !== null) setUpdatingSince(runningSince);
      return;
    }
    const over = outcome !== null && since !== null && endedAt >= since;
    if (over) setUpdatingSince(null);
    // Whoever updated it: this page belongs to the version from before.
    leaving.current = loadAgainFor(data.build);
    if (leaving.current) {
      if (outcome) setWaitedSince(which);
      return;
    }
    if (since === null || over) return;
    const nothing = setTimeout(() => {
      setUpdatingSince(null);
      setNotBegun(true);
    }, Math.max(0, since + NOTHING_MS - Date.now()));
    return () => clearTimeout(nothing);
  }, [away, data, endedAt, outcome, running, runningSince, since, which]);

  // Whatever another tab shows first, this one was waiting too.
  useEffect(() => {
    if (since !== null) setWaitedSince(since);
  }, [since]);

  const waiting = since !== null || running !== null;
  const { answer, version } = data;
  const news =
    !waiting && outcome && closed !== which && isNews({ startedAt: which, endedAt }, { seenBefore, waited, openedAt, refused, answeredAt: answer?.at ?? null }) ? outcome : null;
  const newsAt = news ? which : 0;
  // Shown once in a tab: until the page is left, or somebody closes it.
  useEffect(() => {
    if (newsAt === 0 || leaving.current) return;
    markUpdateSeen(newsAt);
    setWaitedSince(null);
  }, [newsAt]);

  const check = useMutation({
    mutationFn: checkForUpdates,
    networkMode: "always",
    onMutate: () => {
      setNotBegun(false);
      start.reset();
    },
    onSuccess: (view) => queryClient.setQueryData(UPDATE_KEY, view),
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["health"] }),
  });
  const start = useMutation({
    mutationFn: startUpdate,
    networkMode: "always",
    onMutate: () => {
      setNotBegun(false);
      setAsking(false);
      const began = Date.now();
      setUpdatingSince(began);
      return began;
    },
    onError: (_error, _nothing, began) => {
      setUpdatingSince(null);
      setWaitedSince(null);
      setRefused({ from: began ?? 0, to: Date.now() });
      markUpdateSeen(Date.now());
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: UPDATE_KEY }),
  });

  const versionLine = `Wavesmith ${version.number}${version.date ? `, from ${day(version.date)}` : ""}`;
  if (waiting) {
    return (
      <>
        <p className="mt-1 text-sm text-muted-foreground">{versionLine}</p>
        <Progress since={since ?? runningSince ?? openedAt} step={running?.step ?? null} away={away} />
      </>
    );
  }

  const unfinished = data.unfinished
    ? sentence({ status: "unfinished", name: data.unfinished, message: "" })
    : answer?.status === "unfinished"
      ? sentence(answer)
      : null;
  const newer = answer?.status === "newer" ? answer : null;
  const offer = newer
    ? `A newer version is available${newer.date ? `, from ${day(newer.date)}` : ""}.`
    : unfinished
      ? unfinished.plain.join(" ")
      : null;
  const button = newer ? "Update and restart" : "Finish the update";
  const checking = check.isPending || data.checking;
  const place = asksFor(data.place);
  const words = answer && answerWords(answer, now);
  const blocked = data.blocked === null ? null : BLOCKED[data.blocked];

  return (
    <>
      <p className="mt-1 text-sm text-muted-foreground" data-testid="update-version">
        {versionLine}
      </p>

      {news && !(news.status === "cut-short" && offer) ? <Outcome outcome={news} onClose={() => setClosed(which)} /> : null}
      {start.isError ? (
        <Words className="mt-3 text-sm" tone="text-destructive" role="alert"
          testId="update-error"
          said={start.error instanceof UpdateRefused ? refusalWords(start.error.refusal) : { plain: [start.error.message], installer: false, command: [] }}
          label={start.error instanceof UpdateRefused && start.error.refusal.name === "another-way" ? TO_TYPE : undefined}
        />
      ) : notBegun ? (
        <Words
          className="mt-3 text-sm"
          tone="text-destructive"
          role="alert"
          testId="update-error"
          said={{ plain: ["The update did not begin, so nothing was changed. Try again."], installer: false, command: ["If it happens again, open Terminal and type: wavesmith update"] }}
          label={TO_TYPE}
        />
      ) : null}

      {offer ? (
        <div className="mt-4 grid gap-3 rounded-lg border p-3 text-sm" data-testid="update-offer">
          <p className="font-medium" role="status">
            {offer}
          </p>
          {asking && data.blocked === null ? (
            <Confirm label={button} onYes={() => start.mutate()} onNo={() => setAsking(false)} />
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                data-testid="update-start"
                disabled={data.blocked !== null}
                aria-describedby={data.blocked ? "update-blocked" : undefined}
                onClick={() => setAsking(true)}
              >
                {button}
              </Button>
              {blocked ? (
                <p id="update-blocked" className="min-w-0 flex-1 basis-56" data-testid="update-blocked">
                  {blocked.says}
                  {blocked.installer ? <Installer /> : null}
                </p>
              ) : null}
            </div>
          )}
          {blocked?.type ? <More command={[blocked.type]} label={TO_TYPE} /> : null}
          {words && newer ? <p className="text-muted-foreground">Checked {words.when}.</p> : null}
        </div>
      ) : null}

      <div className="mt-4 flex flex-wrap items-center gap-3 text-sm">
        <Button
          variant={offer ? "outline" : "default"}
          data-testid="update-check"
          disabled={checking}
          aria-busy={checking}
          aria-describedby="update-asks"
          onClick={() => check.mutate()}
        >
          {checking ? "Checking…" : "Check for updates"}
        </Button>
        <p id="update-asks" className="min-w-0 flex-1 basis-56 text-muted-foreground" data-testid="update-asks">
          Asks {place} whether a newer Wavesmith exists. Nothing about you or your songs is sent.
        </p>
      </div>
      <div className="mt-3 text-sm empty:hidden" role="status" data-testid="update-answer">
        {checking ? (
          <p>Asking {place}. This can take a moment.</p>
        ) : check.isError ? (
          <p className="text-destructive">{check.error.message}</p>
        ) : words && !offer ? (
          <>
            {words.strong ? <p className="font-medium">{words.strong}</p> : null}
            <Words said={words} tone={words.strong || answer?.old ? "text-muted-foreground" : ""} />
          </>
        ) : null}
      </div>

      <Daily data={data} place={place} save={saveDaily} />

      <Details className="mt-4">
        {data.place ? (
          <p>
            {data.place.local
              ? "No website is asked, because this copy came from this computer."
              : `Like every website, ${place} sees this computer's internet address when it is asked.`}
          </p>
        ) : null}
        {outcome ? (
          <>
            <p data-testid="update-last">
              Last update: {moment(which)}. {outcome.status === "updated" ? "It worked." : "It did not work."}
            </p>
            {news ? null : <Printed log={outcome.log} />}
          </>
        ) : null}
        {version.commit ? (
          <p>
            Exact version: <span className="font-mono text-xs break-all">{version.commit}</span>
          </p>
        ) : null}
      </Details>
    </>
  );
}

const TO_TYPE = "Details: what to type";

function Installer() {
  return (
    <>
      {" "}
      <Link href="/guide#installer" className="underline underline-offset-2">
        How to run the installer
      </Link>
    </>
  );
}

/** What it means, in plain view. What the command printed is for whoever looks closer. */
function Words({ said, tone = "", className = "", role, testId, label }: { said: Said; tone?: string; className?: string; role?: "alert"; testId?: string; label?: string | undefined }) {
  return (
    <div className={`grid gap-1 ${className}`} data-testid={testId}>
      <Lines said={said} className={tone} role={role} />
      <More command={said.command} label={label} />
    </div>
  );
}

function Lines({ said, className = "", role }: { said: Said; className?: string; role?: "alert" | "status" | undefined }) {
  return (
    <div className={`grid gap-1 ${className}`} role={role}>
      {said.plain.map((line, i) => (
        <p key={i} className="min-w-0 break-words">
          {line}
          {said.installer && i === said.plain.length - 1 ? <Installer /> : null}
        </p>
      ))}
    </div>
  );
}

function More({ command, log = [], label = "Details: what the wavesmith command said" }: { command: string[]; log?: string[]; label?: string | undefined }) {
  if (command.length + log.length === 0) return null;
  return (
    <Details label={label}>
      {command.map((line, i) => (
        <p key={i} className="min-w-0 break-words">
          {line}
        </p>
      ))}
      <Printed log={log} />
    </Details>
  );
}

/** The end of what the step that failed printed. */
function Printed({ log }: { log: string[] }) {
  if (log.length === 0) return null;
  return (
    <>
      <p>The last lines before it stopped:</p>
      <pre className="max-h-64 overflow-auto rounded-md bg-muted p-2 text-xs whitespace-pre-wrap break-words text-foreground" tabIndex={0} aria-label="The last lines of the update" data-testid="update-log">
        {log.join("\n")}
      </pre>
    </>
  );
}

function Outcome({ outcome, onClose }: { outcome: NonNullable<UpdateView["outcome"]>; onClose: () => void }) {
  const good = outcome.status === "updated";
  const said = sentence(outcome);
  return (
    <div className="mt-3 flex items-start gap-3 rounded-lg border p-3 text-sm" data-testid="update-outcome" data-outcome={outcome.status}>
      <div className="grid min-w-0 flex-1 gap-1">
        <Lines said={said} className={good ? "font-medium" : ""} role="status" />
        <More command={good ? [] : said.command} log={outcome.log} />
      </div>
      <Button variant="ghost" size="sm" onClick={onClose}>
        Close
      </Button>
    </div>
  );
}

function Confirm({ label, onYes, onNo }: { label: string; onYes: () => void; onNo: () => void }) {
  const yes = useRef<HTMLButtonElement>(null);
  useEffect(() => yes.current?.focus(), []);
  return (
    <div className="grid gap-3" role="group" aria-label={label} data-testid="update-confirm">
      <p id="update-means">Wavesmith stops for a few minutes and comes back by itself. Your songs and settings stay.</p>
      <div className="flex flex-wrap gap-2">
        <Button ref={yes} data-testid="update-yes" aria-describedby="update-means" onClick={onYes}>
          Update now
        </Button>
        <Button variant="ghost" onClick={onNo}>
          Not now
        </Button>
      </div>
    </div>
  );
}

function Progress({ since, step, away }: { since: number; step: NonNullable<UpdateView["running"]>["step"]; away: boolean }) {
  const [now, setNow] = useState(since);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, []);
  const passed = Math.max(0, now - since);
  return (
    <div className="mt-3 grid gap-2 text-sm" data-testid="update-progress">
      <p className="flex items-center gap-2 font-medium" role="status">
        {/* How much is left is not known, so nothing here looks like an amount. */}
        <LoaderCircle className="size-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        Wavesmith is being updated.
      </p>
      <p>
        {away ? "Wavesmith is stopped while the new version is put in place." : step ? STEPS[step] : "Getting ready."}{" "}
        <span className="text-muted-foreground">{formatTime(Math.floor(passed / 1000))} min so far.</span>
      </p>
      {away && passed > LONG_MS ? (
        <div className="grid gap-1" data-testid="update-long">
          <p role="alert">This takes longer than usual. This page goes on by itself when Wavesmith is back.</p>
          <p>
            If it stays like this, choose Start in Wavesmith&apos;s menu bar app. That finishes the update, or puts the version from
            before back. If the update is still at work, it says so and changes nothing.
          </p>
          <Details label={TO_TYPE}>
            <p>
              Open Terminal and type <code>wavesmith start</code>. To see how far the update is, type <code>wavesmith logs -f</code>.
            </p>
          </Details>
        </div>
      ) : (
        <p className="text-muted-foreground">
          It takes a few minutes. Leave this page open: it goes on by itself when Wavesmith is back.
        </p>
      )}
    </div>
  );
}

function Daily({ data, place, save }: { data: UpdateView; place: string; save: (on: boolean) => Promise<unknown> }) {
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: save,
    networkMode: "always",
    onSettled: () => queryClient.invalidateQueries({ queryKey: UPDATE_KEY }),
  });
  const { on, blocked } = data.daily;
  return (
    <div className="mt-4 border-t pt-4 text-sm">
      <div className="flex items-start gap-3">
        <Switch
          id="daily-check"
          className="mt-0.5"
          data-testid="daily-check"
          checked={change.isPending ? change.variables : on}
          disabled={change.isPending || (blocked !== null && !on)}
          aria-describedby="daily-says"
          onCheckedChange={(next) => change.mutate(next)}
        />
        <div className="grid min-w-0 gap-1">
          <Label htmlFor="daily-check">Check for a newer version once a day</Label>
          <p id="daily-says" className="text-muted-foreground">
            While it runs, Wavesmith then asks {place} by itself, at most once in 24 hours, and marks Settings when there is a
            newer version. Without an answer, it tries again after 6 hours. It installs nothing by itself.{blocked ? ` ${blocked}` : ""}
          </p>
          {change.isError ? (
            <p className="text-destructive" role="alert">
              {change.error.message}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
