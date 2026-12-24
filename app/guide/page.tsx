/**
 * /guide — the illustrated guide. Everything a new person needs, in the order
 * they meet it: set up, make a song, shape it, find it again, take it further,
 * then the choices about where words and music are made.
 *
 * Written for people who make music, not software. Screenshots come from
 * `pnpm guide:shots`; re-run it whenever the look changes.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { Shot } from "@/components/guide/shot";

export const metadata: Metadata = { title: "Guide — Wavesmith" };

const SECTIONS = [
  ["start", "Getting started"],
  ["make", "Make a song"],
  ["shape", "Shape it yourself"],
  ["library", "Your Library"],
  ["song", "The song page"],
  ["stems", "Stems and MIDI"],
  ["words", "Help with words"],
  ["engines", "Where the music is made"],
  ["files", "Your files and backups"],
  ["shortcuts", "Shortcuts"],
  ["troubleshooting", "If something goes wrong"],
] as const;

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-20 border-t pt-8">
      <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
      <div className="mt-3 flex flex-col gap-3 leading-relaxed [&_a]:underline [&_a]:underline-offset-2 [&_li]:ml-5 [&_ol]:list-decimal [&_ul]:list-disc">
        {children}
      </div>
    </section>
  );
}

function Term({ children }: { children: React.ReactNode }) {
  return <strong className="font-semibold">{children}</strong>;
}

export default function GuidePage() {
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
      <h1 className="text-2xl font-semibold tracking-tight">Guide</h1>
      <p className="mt-1 text-muted-foreground">
        Wavesmith turns a description into a finished song on your own computer. This page walks through
        everything it can do.
      </p>

      <nav aria-label="On this page" className="ws-surface mt-6 rounded-xl border bg-card p-4">
        <p className="text-sm font-medium">On this page</p>
        <ol className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          {SECTIONS.map(([id, title], i) => (
            <li key={id}>
              <a href={`#${id}`} className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline">
                {i + 1}. {title}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      <div className="mt-8 flex flex-col gap-8">
        <Section id="start" title="1. Getting started">
          <p>
            The first time you open Wavesmith it offers a short setup. It looks at your computer — memory,
            graphics, free disk space — and suggests settings that fit. Nothing is changed without you
            pressing a button, and every step can be skipped.
          </p>
          <Shot name="welcome" alt="The welcome card offering a quick setup" />
          <p>The setup has four steps:</p>
          <ol>
            <li>
              <Term>This computer</Term> — what was found, and whether the pieces Wavesmith needs are in
              place.
            </li>
            <li>
              <Term>Music engine</Term> — whether the engine is running, and which size of planning model
              suits your memory.
            </li>
            <li>
              <Term>Lyric writer</Term> — optional help with words, with a recommended model you can
              download in one click.
            </li>
            <li>
              <Term>Ready</Term> — a four-line summary, then on to your first song.
            </li>
          </ol>
          <Shot name="setup-computer" alt="Setup step one, showing what was found on this computer" />
          <p>
            You can come back to setup at any time from <Link href="/settings">Settings</Link> →{" "}
            <Term>Open setup</Term>.
          </p>
        </Section>

        <Section id="make" title="2. Make a song">
          <p>
            Go to <Link href="/">Create</Link>. Say what you want to hear — a mood, a style, instruments,
            who is singing. A few words are enough; more detail gives you more control. Not sure where to
            start? Press one of the starting points under the box.
          </p>
          <Shot name="create" alt="The Create page with a song description typed in" />
          <ul>
            <li>
              <Term>Instrumental</Term> — switch on for music with no singing. Left off, the song has
              vocals, and the engine writes lyrics if you gave none.
            </li>
            <li>
              <Term>Length</Term> — how long the song should be. Longer songs take longer to make.
            </li>
            <li>
              <Term>Takes</Term> — how many versions to make at once. Each take is a different performance
              of the same idea, so you can keep your favourite.
            </li>
            <li>
              <Term>Improve description</Term> — appears when a lyric writer is set up. It rewrites your
              idea as a fuller music description. If you do not like the result, press Undo.
            </li>
          </ul>
          <p>
            Press <Term>Forge</Term>. Progress appears just below, and you can keep working while it runs —
            songs are made one at a time, in the order you asked for them.
          </p>
          <Shot name="create-done" alt="Finished takes listed under the Forge button" />
        </Section>

        <Section id="shape" title="3. Shape it yourself">
          <p>
            The <Term>Advanced</Term> tab is for when you know what you want. Everything here is optional;
            anything you leave alone, the engine decides.
          </p>
          <Shot name="create-advanced" alt="The Advanced tab with lyrics and musical settings" />
          <ul>
            <li>
              <Term>Lyrics</Term> — the words to sing, exactly as you write them. Put section names on
              their own line in square brackets — [Verse], [Chorus], [Bridge] — so the engine knows the
              shape of the song.
            </li>
            <li>
              <Term>Write lyrics</Term> — asks your lyric writer for a draft from your description. Edit it
              as much as you like.
            </li>
            <li>
              <Term>Plan it for me</Term> — the music engine plans the whole song and fills in lyrics,
              tempo, key and length for you to adjust. Anything you already set is kept.
            </li>
            <li>
              <Term>Style words</Term> — extra words that steer the sound: genres, moods, instruments, the
              kind of voice.
            </li>
            <li>
              <Term>Tempo (BPM)</Term> — speed in beats per minute. Around 70 is slow, 120 is a dance
              pulse, 170 is frantic.
            </li>
            <li>
              <Term>Key</Term> and <Term>Time signature</Term> — handy when the song has to fit with
              something you already have.
            </li>
            <li>
              <Term>Seed</Term> — a number that pins down the randomness. The same seed with the same
              settings gives the same song again; leave it empty for something new each time.
            </li>
          </ul>
          <p>
            What you type is kept if you leave the page or close the window, so a half-written song is
            never lost.
          </p>
        </Section>

        <Section id="library" title="4. Your Library">
          <p>
            Every finished song lands in the <Link href="/library">Library</Link>, newest first. Takes made
            together are grouped. Press play on any cover to listen; the player stays at the bottom of the
            window while you move around.
          </p>
          <Shot name="library" alt="The Library showing songs as a grid of covers" />
          <ul>
            <li>Search by title or by the description you typed.</li>
            <li>Mark favourites with the heart, then show favourites only.</li>
            <li>Switch between a grid of covers and a compact list.</li>
            <li>
              <Term>Export list</Term> saves your songs&apos; titles, lyrics and details as one file;{" "}
              <Term>Import list</Term> brings such a file back in.
            </li>
          </ul>
        </Section>

        <Section id="song" title="5. The song page">
          <p>
            Click a song to open it. The waveform shows the whole song — click anywhere on it to jump
            there. If another song is already playing it keeps playing until you press Play here.
          </p>
          <Shot name="song" alt="A song page with its cover, waveform and download buttons" />
          <ul>
            <li>
              <Term>WAV</Term> is full quality — use it for editing and mixing. <Term>MP3</Term> is much
              smaller — use it for sharing.
            </li>
            <li>
              <Term>Song details</Term> are your own notes: title, tempo, key, lyrics. Changing them does
              not change the audio.
            </li>
            <li>
              <Term>Suggest titles</Term> asks your lyric writer for five ideas; click one to use it.
            </li>
            <li>
              <Term>Delete song</Term> removes the song with its stems and MIDI. It cannot be undone.
            </li>
          </ul>
        </Section>

        <Section id="stems" title="6. Stems and MIDI">
          <p>
            <Term>Split into stems</Term> separates a song into four tracks — vocals, drums, bass and
            everything else — so you can remix it or bring the parts into your music software. It takes a
            few minutes and you can keep listening meanwhile.
          </p>
          <Shot name="song-stems" alt="The four stems of a song, each with its own player" />
          <p>
            <Term>Export MIDI</Term> turns audio into notes you can open in your music software and play
            with any instrument. Treat the notes as a starting point rather than a perfect score. A single
            stem — bass or vocals — comes out much cleaner than the full song, so split into stems first.
          </p>
          <Shot name="song-midi" alt="MIDI export with a choice of which part to convert" />
        </Section>

        <Section id="words" title="7. Help with words">
          <p>
            A lyric writer drafts lyrics, improves descriptions and suggests titles. It is optional —
            without one, the music engine still writes its own lyrics whenever the lyrics box is empty.
            Choose a writer in <Link href="/settings#lyric-writer">Settings → Lyric writer</Link>.
          </p>
          <Shot name="settings-writer" alt="The lyric writer choices in Settings" />
          <ul>
            <li>
              <Term>On this computer</Term> — a writing model that runs here through Ollama, a free app.
              Private, works offline, and the default. Setup recommends a model that fits your memory.
            </li>
            <li>
              <Term>Connect Grok (uses the Grok CLI)</Term> — if you have a Grok subscription and the Grok
              command-line app is installed and signed in, Wavesmith can ask it to write. Requests count
              against your Grok plan. Wavesmith never sees your Grok password or login.
            </li>
            <li>
              <Term>API key</Term> — pay-per-use access with your own key from xAI, OpenAI, Google or
              OpenRouter, or a compatible server you run yourself. Keys are stored only on this computer.
            </li>
            <li>
              <Term>Off</Term> — no lyric writer.
            </li>
          </ul>
          <h3 className="mt-2 font-medium">What leaves your computer, and whose rules apply</h3>
          <p>
            With the writer on this computer, nothing leaves it. With Grok or an API key, your song
            description — and any lyrics you ask it to work on — are sent to that service, and{" "}
            <Term>that service&apos;s content rules apply</Term>: it may refuse a request or soften the
            result. Wavesmith itself never filters or changes what you write, on any path. Each choice in
            Settings says what is sent and links to the service&apos;s published rules.
          </p>
          <p>
            The <Term>Explicit</Term> switch on the Create page only tells the writer that strong language
            and adult themes are welcome. It cannot override a service&apos;s own rules.
          </p>
        </Section>

        <Section id="engines" title="8. Where the music is made">
          <p>
            By default the music is made on this computer by the built-in engine: free, private, offline,
            and with no limits on what you make. That is all most people need.
          </p>
          <Shot name="settings-engine" alt="The music engine choices in Settings" />
          <p>
            If you already pay for ElevenLabs or for Google&apos;s Gemini API, you can optionally have
            songs made by those services instead, in{" "}
            <Link href="/settings#music-engine">Settings → Music engine</Link>. Before you switch, know
            that:
          </p>
          <ul>
            <li>your description and lyrics are sent to that service, and each song costs money there;</li>
            <li>
              the service&apos;s content rules apply — for example, neither accepts artist names or
              existing lyrics;
            </li>
            <li>some controls on the Create page (key, tempo, seed) do not apply;</li>
            <li>
              these two connections are marked Experimental: they follow each service&apos;s published
              instructions but have not yet been tried with a live paid account.
            </li>
          </ul>
          <p>You can switch back to the engine on this computer at any time.</p>
        </Section>

        <Section id="files" title="9. Your files and backups">
          <p>
            Everything you make is kept in one folder on this computer.{" "}
            <Link href="/settings#your-files">Settings → Your files</Link> shows where it is and how much
            space it uses. To back up, copy that folder like any other. Nothing is uploaded anywhere.
          </p>
          <p>
            Songs are large — roughly 10 MB a minute as WAV — and models are several GB each, so keep an
            eye on free disk space if you make a lot.
          </p>
        </Section>

        <Section id="shortcuts" title="10. Shortcuts">
          <ul>
            <li>
              <kbd className="rounded border bg-muted px-1.5 py-0.5 text-sm">Space</kbd> — play or pause,
              from anywhere except while typing in a box.
            </li>
            <li>Click the waveform on a song page to jump to that point.</li>
            <li>Hover over, or tap, any small “?” for a one-line explanation.</li>
          </ul>
        </Section>

        <Section id="troubleshooting" title="11. If something goes wrong">
          <h3 className="font-medium">“The music engine isn&apos;t running”</h3>
          <p>
            Quit Wavesmith completely and start it again — the engine starts with it. If you start
            Wavesmith from a terminal, use <code className="rounded bg-muted px-1">wavesmith</code> (or{" "}
            <code className="rounded bg-muted px-1">scripts/start.sh</code> inside the Wavesmith folder),
            which starts both the app and the engine.
          </p>
          <h3 className="mt-2 font-medium">“The music engine is warming up” for a long time</h3>
          <p>
            The first start loads several GB into memory and takes about a minute. The very first start
            after installing also downloads the models, which depends on your connection. Later starts are
            quick.
          </p>
          <h3 className="mt-2 font-medium">A song failed</h3>
          <p>
            The reason is shown where the progress bar was. Pressing Forge again is usually enough. If
            your computer is short on memory, close other large apps, ask for one take instead of several,
            or choose a smaller planning model in setup.
          </p>
          <h3 className="mt-2 font-medium">The lyric writer says it is not ready</h3>
          <p>
            Settings → Lyric writer shows the reason — most often that Ollama is not open, or the chosen
            model has not been downloaded. Use <Term>Send a test request</Term> there to check; it makes one
            small request and shows the answer.
          </p>
          <h3 className="mt-2 font-medium">Stem separation or MIDI export is “not installed”</h3>
          <p>
            Run <code className="rounded bg-muted px-1">wavesmith setup</code> in Terminal (or the
            Wavesmith installer again); it adds whatever is missing without touching your songs. To add
            them by hand, the commands are in the project&apos;s README under “Troubleshooting”.
          </p>
          <h3 className="mt-2 font-medium">A service refused my lyrics</h3>
          <p>
            That is the service&apos;s own content rules, not Wavesmith. Rephrase, or switch the lyric
            writer to <Term>On this computer</Term>, where no service is involved.
          </p>
        </Section>
      </div>
    </main>
  );
}
