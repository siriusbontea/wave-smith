/**
 * app/guide/page.tsx — the Guide: how to use Wavesmith, with pictures.
 * An unfinished setup does not cover it (components/setup-gate.tsx).
 *
 * Written for someone who has never used it. Button names are the ones on
 * screen. Sizes, speeds and prices are left to Settings and the README, so they
 * are kept in one place. The pictures come from scripts/guide-shots.mjs; take
 * them again when a screen changes.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { Shot } from "@/components/guide/shot";
import { classifyRequest } from "@/lib/phone/access";
import { DISK_ROOM_GB, ENGINE_PEAK_GB, LOADED_ROOM_GB, LONGER_ROOM_GB } from "@/lib/setup/room-limits";
import { setupCommand } from "@/lib/setup/setup-command";

export const metadata: Metadata = { title: "Guide · Wavesmith" };

/** What to type in Terminal. On a phone the folder is left out: it can only be typed on the computer. */
interface Lines {
  folder: string | null;
  installer: string;
  /** The computer Wavesmith runs on, not the one that shows the page. */
  mac: boolean;
}

async function linesFor(): Promise<Lines> {
  const mac = process.platform === "darwin";
  const request = new Request("http://guide.invalid", { headers: await headers() });
  // Worked out on each visit, so it names the folder the app runs in, not the one it was built in.
  const [folder, installer] = setupCommand().split(" && ") as [string, string];
  return { folder: classifyRequest(request) === "mac" ? folder : null, installer, mac };
}

function Line({ lines, run, testId }: { lines: Lines; run: string; testId?: string }) {
  return (
    <pre className="overflow-x-auto rounded-lg border bg-card p-4 text-sm" data-testid={testId}>
      <code>{lines.folder ? `${lines.folder} && ${run}` : run}</code>
    </pre>
  );
}

interface Section {
  id: string;
  title: string;
  body: ReactNode;
}

function B({ children }: { children: ReactNode }) {
  return <strong className="font-medium text-foreground">{children}</strong>;
}

function To({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="underline underline-offset-4">
      {children}
    </Link>
  );
}

function Steps({ children }: { children: ReactNode }) {
  return <ol className="flex list-decimal flex-col gap-2 pl-6">{children}</ol>;
}

function Points({ children }: { children: ReactNode }) {
  return <ul className="flex list-disc flex-col gap-2 pl-6">{children}</ul>;
}

const commands = (mac: boolean): [string, string][] => [
  ["wavesmith start", "Starts the music engine and the page, then opens the page."],
  ["wavesmith stop", "Stops both."],
  ["wavesmith status", "Says whether they are running."],
  ["wavesmith open", "Opens the page."],
  ["wavesmith update", "Gets the newest version, and starts Wavesmith again if it was running. Your songs stay."],
  ["wavesmith doctor", "Checks this computer and prints a fix for each problem."],
  ["wavesmith logs", "Shows the recent log, the app's own notes on what it did."],
  ["wavesmith uninstall", `Removes ${mac ? "the menu bar app, the login item and this command" : "this command, its log and the tools the installer downloaded for it"}. It asks before it deletes songs or models, and gives their size. At the end it says what it removed, what stays, and a line that removes the Wavesmith folder. The Wavesmith folder stays, with the settings file .env in it.`],
];

const sections = (lines: Lines): Section[] => [
  {
    id: "first-song",
    title: "Make your first song",
    body: (
      <>
        <Steps>
          <li>
            Open <To href="/">Create</To>.
          </li>
          <li>
            In <B>Describe your song</B>, say what you want to hear: the style, the instruments, the mood, the kind of
            voice. Plain words are fine.
          </li>
          <li>
            Press <B>Forge</B> at the bottom of the page. That is the button that makes the song.
          </li>
          <li>
            Wait for <B>Done</B> to appear under the button, then choose <B>Open in Library</B> and press play.
          </li>
        </Steps>
        <Shot
          name="create"
          alt="The Create page. The box Describe your song holds a short description, with Improve description, Start over and six ready-made ideas below it."
        />
        <p>
          <B>The first song after a start takes longer.</B> The music engine loads its models, the large files it makes music
          with, only when you make a song. Until then a yellow line at the top says so. That is normal, and waiting does not
          clear it: press Forge.
        </p>
        <p>
          You do not need lyrics. If you leave them out, the words are written for you. For music without a voice, turn on{" "}
          <B>Instrumental</B>.
        </p>
        <p>
          <B>Variations</B> is how many versions you get from one press. Each version is called a take. <B>Length</B> can
          stay on Auto.
        </p>
        <Shot
          name="forge"
          alt="The lower part of Create: Length, Variations set to 2, the wide Forge button, and a finished song below it that says Done, 2 takes, Open in Library."
        >
          Songs are made one at a time. You can press Forge again while one is being made, and the next one waits here.
        </Shot>
        <p>
          <B>Stop</B> ends a song while it waits or while the models load. Once the engine on this computer has begun a song, it
          cannot be stopped.
        </p>
      </>
    ),
  },
  {
    id: "lyrics",
    title: "Write the lyrics, or have them written",
    body: (
      <>
        <p>
          Type or paste your words into <B>Lyrics</B>. Put a tag on its own line before each part, such as{" "}
          <code>[verse]</code> or <code>[chorus]</code>. The tags are not sung. They show where the parts begin, and later
          you can change one part alone.
        </p>
        <Shot
          name="lyrics"
          alt="The Lyrics box with a verse and a chorus, each under its own tag. Above it are Instrumental, Language, Style, Explicit, Generate lyrics and Enhance."
        />
        <Points>
          <li>
            <B>Language.</B> Choose the language of the words, or leave it on Auto to detect it from the lyrics. Use one
            language per song. Songs that mix languages can work, but the result varies.
          </li>
          <li>
            <B>Generate lyrics</B> writes words from your description, and you can edit them before you forge. If another
            service writes for you, the button carries its name, such as <B>Write with Grok</B>.
          </li>
          <li>
            <B>Explicit</B> tells the writer that strong language is welcome.
          </li>
          <li>
            <B>Enhance</B> asks the music engine to rewrite your description. It can also replace the lyrics and fill in
            settings you left on Auto. It needs the music engine on this computer, and it stays grey until the first song
            has loaded the models.
          </li>
          <li>
            <B>Style</B> is for a few extra words, such as “dreamy, soft drums”. They are added to your description.
          </li>
        </Points>
        <p>
          If you do not see Generate lyrics or Explicit, no writer is set up yet. See{" "}
          <To href="#writers">Choose who writes the words</To>. Your own words are sent to the music engine as you typed
          them. Wavesmith does not filter them.
        </p>
      </>
    ),
  },
  {
    id: "presets",
    title: "Start from a preset, and set the details",
    body: (
      <>
        <p>
          The buttons under the description, such as <B>Chill lo-fi sunset</B>, are ready-made descriptions. Press one, then
          change it as you like. <B>Improve description</B> turns a short idea into a fuller one, if a writer is set
          up.
        </p>
        <Shot
          name="undo"
          alt="A description after Improve description made it longer. Below it, a line says what Undo brings back, next to an Undo button."
        >
          If a button replaces something you typed, Undo brings it back. That works until you forge.
        </Shot>
        <p>
          Your unfinished song stays in this browser when you leave the page. <B>Start over</B> clears it.
        </p>
        <p>
          The <B>Advanced</B> tab has four more settings. Leave any of them alone and the engine decides.
        </p>
        <Points>
          <li>
            <B>BPM</B> is the speed, in beats per minute.
          </li>
          <li>
            <B>Key</B> is the set of notes the song is built on, such as A minor.
          </li>
          <li>
            <B>Time signature</B> is how the beats are counted.
          </li>
          <li>
            <B>Seed</B> is the number that chance starts from. Leave it empty for something new each time.
          </li>
        </Points>
        <Shot
          name="advanced"
          alt="The Advanced tab with BPM, Key, Time signature, Seed, Length and Variations. A small note explains Time signature."
        >
          Press a question mark to read what a setting does.
        </Shot>
        <p>
          Back on the <B>Simple</B> tab, a line that starts with <B>Also set for this song</B> lists the details that are
          still on. <B>Set back to Auto</B> clears them.
        </p>
      </>
    ),
  },
  {
    id: "library",
    title: "Find and play your songs",
    body: (
      <>
        <p>
          Every finished song is in the <To href="/library">Library</To>, newest first. Takes from the same press of Forge
          stay together, with a label such as “2 variations”.
        </p>
        <Shot
          name="library"
          alt="The Library: a search box, Favorites, Export, Import, tags, and song covers in rows. Two takes of one song and four takes of another are grouped."
        />
        <Points>
          <li>Point at a cover and press play to listen. On a phone the play button is always there. The player stays at the bottom while you move around the app.</li>
          <li>The space bar plays and pauses, unless you are typing or a button is selected.</li>
          <li>
            The heart marks a favorite. <B>Favorites</B> shows only those, and a tag shows only the songs that have it.
          </li>
          <li>Press a title or a cover to open the song’s own page.</li>
          <li>
            <B>Export</B> saves a list of your songs and their details. It does not contain the sound. <B>Import</B>{" "}
            reads such a list back in, on the computer. It replaces the details of songs you already have. A song whose sound
            is no longer there appears in the list but does not play.
          </li>
        </Points>
        <p>
          <B>To back up your songs,</B> stop Wavesmith and copy the whole data folder. It holds the sound and the list, and it
          is the folder named data inside Wavesmith’s folder, unless you moved it. <To href="/settings">Settings</To> shows
          where it is, under <B>Storage</B>. Keys you saved are in it too, so keep the copy private.
        </p>
        <p>
          <B>To put a backup back,</B> stop Wavesmith first. Move the data folder that is there now somewhere else, put your copy
          in its place under the same name, and start Wavesmith. Everything is then as it was on the day of the copy. Songs made
          since are only in the folder you moved. On another computer, install Wavesmith before you do this.
        </p>
      </>
    ),
  },
  {
    id: "song-page",
    title: "Open a song, rename it, download it",
    body: (
      <>
        <p>
          A song’s page has everything you can do with it. Press anywhere on the waveform, the picture of the sound, to jump
          to that moment. <B>Speed</B> slows the playback down or speeds it up while you listen. It does not change the song.
        </p>
        <Shot
          name="song"
          alt="A song's page: cover, title, Play and Download MP3, the waveform, the start of Sections, and the player at the bottom."
        >
          Songs made on this computer can also be downloaded as WAV, a larger file without compression.
        </Shot>
        <p>
          Under <B>Song details</B> you can change the title, the tempo, the key, the time signature and the
          lyrics text.
          Press <B>Save changes</B> to keep them. This changes what is written about the song, not how it sounds.
        </p>
        <Shot
          name="titles"
          alt="The Song details panel with Title, BPM, Key and Time signature. Three title ideas are shown under Suggest titles."
        >
          Suggest titles gives you ideas when a writer is set up. Pick one, then save.
        </Shot>
        <p>
          <B>Delete</B> removes the song for good.
        </p>
      </>
    ),
  },
  {
    id: "section",
    title: "Change one section",
    body: (
      <>
        <Steps>
          <li>
            Open the song and find the part under <B>Sections</B>.
          </li>
          <li>Change its words, or leave them as they are.</li>
          <li>
            Press the button under it, such as <B>Regenerate Verse</B>.
          </li>
        </Steps>
        <Shot
          name="section"
          alt="The verse of a song with its lines and words, a box with the changed lyrics, and the button Regenerate Verse."
        />
        <p>
          That stretch of the song is made again, music and voice together. The rest is kept. The result is a new song in your
          Library, and the original stays as it was.
        </p>
        <p>
          The parts come from the tags in your lyrics. A song without tags has one section in the middle. This needs the music
          engine on this computer.
        </p>
      </>
    ),
  },
  {
    id: "longer",
    title: "Make a song longer",
    body: (
      <>
        <p>
          Further down under Sections is <B>Make it longer</B>. Choose <B>+15s</B> or <B>+30s</B>, add words for the new ending
          if you want, and press the button.
        </p>
        <Shot
          name="longer"
          alt="Make it longer: the choices +15s and +30s, a box for new words at the end, and the button Make it longer."
        />
        <p>
          This takes longer than a new song and needs more room, because the engine has to load another model first. The page
          warns you when the startup disk is too full for it. The longer version is saved as a new song. If the result is not longer, nothing is saved
          and Wavesmith says so. This needs the music engine on this computer.
        </p>
      </>
    ),
  },
  {
    id: "timing",
    title: "Time the lyrics",
    body: (
      <>
        <p>
          At first Wavesmith only estimates when each line is sung. If a changed section starts too early or too late, choose
          the <B>Vocal language</B> and press <B>Time the lyrics</B>. A tool on this computer listens to the song and finds when
          each word is sung. Lines it did not hear clearly get a guess between the lines around them, and are marked{" "}
          <B>estimated</B>.
        </p>
        <Shot
          name="timing"
          alt="The Sections panel with Vocal language, the button Time the lyrics, and a verse with a time in front of each line."
        >
          The times in this picture are estimates, as the panel says.
        </Shot>
        <p>
          If the tool hears fewer than half of the lines, the page says so and the times stay as they were. A short song often does
          not sing every line. If you split the song into parts first, the tool listens to the voice alone. If you change the lyrics text later, time
          them again.
        </p>
      </>
    ),
  },
  {
    id: "parts",
    title: "Split a song into parts",
    body: (
      <>
        <p>
          Under <B>Parts of the song</B>, press <B>Split into parts</B>. You get four recordings, often called stems: vocals,
          drums, bass, and everything else. It can take a few minutes, and you can keep listening.
        </p>
        <Shot
          name="parts"
          alt="Parts of the song: a small player each for Vocals, Drums, Bass and Other, and the button Download parts."
        >
          Download parts saves all four in one ZIP file, for use in a music program.
        </Shot>
      </>
    ),
  },
  {
    id: "notes",
    title: "Get the notes as a file",
    body: (
      <>
        <p>
          <B>Notes file</B> turns the sound into a MIDI file. MIDI holds notes instead of sound, so a music program can show
          them, change them, or play them with another instrument.
        </p>
        <Shot
          name="notes"
          alt="The Notes file panel with a finished file for the full mix, Download notes, a choice of what to listen to, and Make the notes again."
        />
        <p>
          The notes are a guess, so expect mistakes. A single part, such as the bass or the voice, works better than the full
          mix. Split the song first, then choose the part next to <B>Make a notes file</B>.
        </p>
      </>
    ),
  },
  {
    id: "writers",
    title: "Choose who writes the words",
    body: (
      <>
        <p>
          <To href="/settings">Settings</To> has a panel called <B>Connection</B>. It decides who writes lyrics, improves
          descriptions and suggests titles. It does not decide where the music is made.
        </p>
        <Shot
          name="connection"
          alt="The Connection panel in Settings, with Mode set to Local only, and Lyrics set to Standard."
        />
        <Points>
          <li>
            <B>Local only</B> is the standard choice. Nothing is sent to a writing service. The words come from Ollama, a free
            program that runs writing models on this computer. Without it, the writing buttons are hidden and the rest works.
            Choose its model under <B>Writer on this computer</B>.
          </li>
          <li>
            <B>Grok hybrid</B> uses Grok with a key from xAI, the company behind it. A key is a password for a program.
          </li>
          <li>
            <B>Grok subscription (via Grok Build)</B> uses the Grok Build program you are signed in to on this computer. It
            draws on the same weekly usage as Grok itself.
          </li>
          <li>
            <B>Another service (your own key)</B> uses OpenAI, Google Gemini, OpenRouter, or an address you enter.
          </li>
        </Points>
        <Shot
          name="other-service"
          alt="Connection with Another service chosen and OpenAI selected. It says what is sent, and has boxes for the model and the key, both without a saved key."
        >
          Settings says what is sent before you save a key.
        </Shot>
        <p>
          <B>What is sent.</B> With any choice but Local only, asking for lyrics sends your description, style, language and the
          Explicit choice to that service. <B>Improve description</B> sends the description and whether the song is
          instrumental. <B>Suggest titles</B> sends that song’s description and lyrics. Your audio is never sent. A service may
          refuse a request under its own rules.
        </p>
        <p>
          <B>Who is paid.</B> With a key, you pay that company directly. The Grok subscription needs no key and counts against
          its weekly usage. If you enter the address of a server on this computer, Wavesmith sends the request nowhere else.
        </p>
        <p>
          <B>Your keys stay on this computer.</B> A key you save is a file in the data folder, and Wavesmith sends it only to the
          service it belongs to.
        </p>
        <p>
          If a service fails, Wavesmith says so and uses the writer on this computer if there is one. The settings for OpenAI,
          Google Gemini and OpenRouter have not been tried with a live account.
        </p>
        <p>
          <B>Unrestricted (local only)</B>, under Lyrics, keeps all of these services out of the writing. It does not change the
          music engine: if you selected a hosted one, your lyrics are still sent to that company.
        </p>
      </>
    ),
  },
  {
    id: "engine",
    title: "Check the music engine and this computer",
    body: (
      <>
        <p>
          The music engine is the program that makes the sound. In <To href="/settings">Settings</To>, the <B>Engine</B> panel
          says how it is doing. <B>Starting</B> is normal after each start. It changes to <B>Ready</B> once your first song has
          loaded the models. <B>Run test generation</B> makes a short test song, which loads them too.
        </p>
        <Shot
          name="engine"
          alt="The Engine panel: Music engine set to This computer, Status Ready, the time of the last song, closed details, and Run test generation."
        >
          This is demo mode, which is always Ready. Yours says Starting before the first song.
        </Shot>
        <p>
          <B>This computer</B>, in the same panel, shows the chip, the memory, and which planning model suits them. The planning
          model reads your description before any sound is made.
        </p>
        <Shot
          name="this-computer"
          alt="This computer: an example Mac with 24 GB of memory. Standard is suggested and selected, Small can be downloaded, and Large is not offered."
        >
          An example. Yours shows your own computer.
        </Shot>
        <p>
          Standard comes with setup, and you can stay with it. <B>Download</B> gets another one, and <B>Use</B> switches to it.
          The change counts from the next time the engine loads its models, for example after you stop and start Wavesmith.
          Settings also says when Wavesmith has not been tried with a model.
        </p>
      </>
    ),
  },
  {
    id: "hosted",
    title: "Use a hosted music engine (optional)",
    body: (
      <>
        <p>
          Songs are made on this computer. If you already pay for <B>ElevenLabs Music</B> or <B>Google Lyria</B>, you can choose
          it under <B>Music engine</B> in Settings and add your key. New songs are then made there.
        </p>
        <Shot
          name="hosted-engine"
          alt="Music engine set to ElevenLabs Music. The panel says it is experimental, what is sent, that each variation is charged, and has an empty box for a key."
        />
        <Points>
          <li>
            Both are <B>experimental</B>. They were written from the published documents and have not been run against a live
            account.
          </li>
          <li>Your description and lyrics are sent to that company, and its own rules apply.</li>
          <li>The company charges you for every variation.</li>
          <li>
            Changing a section, Make it longer and Enhance still need <B>This computer</B>. Parts, notes and lyric timing work
            either way.
          </li>
          <li>
            <B>Stop</B>, next to the song being made on Create, ends what is left. Takes that are finished are kept. The
            company may still charge for the song it was making.
          </li>
        </Points>
      </>
    ),
  },
  {
    id: "looks",
    title: "Change how Wavesmith looks",
    body: (
      <>
        <p>
          In <To href="/settings">Settings</To>, go to <B>Appearance</B>. Choose light or dark, then one of eight looks. A look
          changes the colors, the lettering and the shapes.
        </p>
        <Shot
          name="appearance"
          alt="The Appearance panel: Light or dark, eight looks with small previews, and color choices for Accent and Background."
        />
        <p>
          You can also change the <B>Accent</B>, the color of buttons and the waveform, and the <B>Background</B>. If a color
          would make words hard to read, Wavesmith uses the nearest shade that works.{" "}
          <B>Use the look&apos;s own colors</B> puts them back. Your choice is kept in this browser only.
        </p>
      </>
    ),
  },
  {
    id: "phone",
    title: "Use it from your phone",
    body: (
      <>
        <p>
          The computer still makes the music, so it has to stay on. The phone reaches it through Tailscale, an app that connects
          your own devices privately.
        </p>
        <Steps>
          <li>Install Tailscale on {lines.mac ? "the Mac" : "the computer"} and on the iPhone, and sign in to the same account on both.</li>
          <li>
            On {lines.mac ? "the Mac" : "the computer"}, open <To href="/settings">Settings</To> and press <B>Turn on</B> under <B>Use from a phone</B>.
          </li>
          <li>
            Point the iPhone’s camera at the code, open the link, and tap <B>Pair</B>.
          </li>
          <li>
            In Safari, tap Share, then <B>Add to Home Screen</B>. Wavesmith then opens like an app.
          </li>
        </Steps>
        <Shot
          name="phone-settings"
          alt="Use from a phone, turned on: a square code to scan, the same code as letters, an address, and one paired iPhone with Rename and Remove."
        >
          The address and the code are examples and lead nowhere. A real code works for 10 minutes, then a new one appears.
        </Shot>
        <Shot name="phone-create" alt="Create on a narrow phone screen, with the description, the presets, Language and Style below each other." />
        <Points>
          <li>
            <B>Remove</B> forgets one phone. <B>Turn off</B> forgets all of them.
          </li>
          <li>A phone cannot change the music engine, keys or models. Do that on the computer.</li>
          <li>
            <B>A paired phone can spend your money.</B> If a paid writing service or a hosted music engine is on, the phone uses
            it with the key on the computer, and that company may charge you.
          </li>
          <li>
            <B>Home Wi-Fi (advanced)</B> works without Tailscale, but the connection is not encrypted. It ends when you quit
            Wavesmith.
          </li>
        </Points>
      </>
    ),
  },
  {
    id: "start-stop",
    title: "Start and stop Wavesmith",
    body: (
      <>
        {lines.mac ? (
          <>
        <p>
          <B>From the menu bar.</B> The installer puts Wavesmith in the Applications folder inside your home folder. Open it,
          and a music note appears at the top of the screen, with <B>Start</B>, <B>Stop</B>, <B>Open Wavesmith</B>,{" "}
          <B>Status</B>, <B>Check for Updates…</B>, <B>Launch at Login</B> and <B>Quit</B>. Quit only removes the note. Use Stop to stop Wavesmith.
        </p>
        <p>
          The first time, macOS may refuse to open it, because the app is not signed. Right-click it, choose <B>Open</B>, then{" "}
          <B>Open</B> again. Launch at Login starts Wavesmith right away, and again each time you log in.
        </p>
        <p>
          <B>From Terminal,</B> the Mac app where you type commands. To open it, press Command and the space bar, type{" "}
          <code>Terminal</code>, and press Return. Type one of these and press Return:
        </p>
          </>
        ) : (
          <p>Open a terminal window, type one of these and press Return:</p>
        )}
        <dl className="flex flex-col gap-3 rounded-lg border bg-card p-4 text-sm">
          {commands(lines.mac).map(([command, meaning]) => (
            <div key={command} className="grid gap-1 sm:grid-cols-[12rem_1fr]">
              <dt>
                <code>{command}</code>
              </dt>
              <dd>{meaning}</dd>
            </div>
          ))}
        </dl>
        <p>
          The page is at <code>http://127.0.0.1:3000</code>. That address works only on this computer.
        </p>
        <Shot name="setup" alt="The setup screen: Downloading the music models, a progress bar at 42 percent, and About 15 minutes left.">
          After the first start you may see this. The models are large, so it takes a while. The numbers are an example.
        </Shot>
        <Shot name="first-visit" alt="The first visit: a small window over the Create page, Step 1 of 4, with Skip tour and Next.">
          The first time, a short tour shows you around.
        </Shot>
      </>
    ),
  },
  {
    id: "updating",
    title: "Update Wavesmith",
    body: (
      <>
        <Steps>
          <li>
            On {lines.mac ? "the Mac" : "the computer"}, open <To href="/settings#updates">Settings</To>, go to <B>Updates</B> and press{" "}
            <B>Check for updates</B>. The line beside it names the site that is asked.
          </li>
          <li>
            If there is a newer version, press <B>Update and restart</B>, then <B>Update now</B>.
          </li>
          <li>Leave the page open. Wavesmith stops for a few minutes, comes back by itself, and the page says how it went.</li>
        </Steps>
        <Shot
          name="updates"
          alt="The Updates panel: the version that runs, A newer version is available with the button Update and restart, Check for updates, and the switch Check for a newer version once a day, turned off."
        >
          The version and the days are examples.
        </Shot>
        <Points>
          <li>Your songs and settings stay.</li>
          <li>
            If something does not work, the version from before is put back and started again. The page says so, and{" "}
            <B>Details</B> shows what was printed before it stopped.
          </li>
          <li>An update waits while a song is being made or a model is being downloaded. The page says so beside the button.</li>
          <li>
            Wavesmith never asks for a newer version by itself, unless you turn on <B>Check for a newer version once a day</B>.
            Then a dot on Settings tells you when there is one. It is never installed without you.
          </li>
          <li>
            If the last update did not finish, for example because the computer was switched off, the same panel offers{" "}
            <B>Finish the update</B>. If Wavesmith was stopped then, start it: that finishes the update first, or puts the
            version from before back.
          </li>
          <li>
            If a setup of Wavesmith was broken off, <To href="#installer">run the installer again</To>. It goes on where it stopped.
          </li>
          <li>
            {lines.mac ? (
              <>
                <B>Check for Updates…</B> in the menu bar does the same, also when Wavesmith is stopped. In Terminal it is{" "}
              </>
            ) : (
              "In Terminal it is "
            )}
            <code>wavesmith update</code>.
          </li>
        </Points>
      </>
    ),
  },
  {
    id: "trouble",
    title: "When something goes wrong",
    body: (
      <>
        <p>A line at the top of the page says what is wrong and what to do.</p>
        <Shot
          name="engine-stopped"
          alt="A red line above the page: The music engine is not running. It says to type wavesmith stop, then wavesmith start."
        />
        <Points>
          <li>
            <B>The music engine is not running.</B> In Terminal, type <code>wavesmith stop</code>, then{" "}
            <code>wavesmith start</code>.
          </li>
          <li>
            <B>The music engine is starting.</B> Nothing is wrong. The first time after an installation this can take a few
            minutes. You can already press Forge: your song waits for the engine.
          </li>
          <li>
            <B>The music engine loads its models when you make the first song.</B> Nothing is wrong. Press Forge on{" "}
            <To href="/">Create</To>, once. While the models load for your song, the line says so.
          </li>
          <li>
            <B>The computer gets slow while a song is made.</B>{" "}
            {lines.mac ? (
              <>
                For a moment in each song the music engine needs more than a 32 GB Mac’s memory, and macOS writes the rest
                to the startup disk. Close large programs, and have {DISK_ROOM_GB} GB free there before the first song after
                a start, and {LONGER_ROOM_GB} GB before Make it longer. Wavesmith warns you when there is less. For later
                songs less is enough, and it warns below {LOADED_ROOM_GB} GB.
              </>
            ) : (
              <>
                For a moment in each song the music engine needed up to {ENGINE_PEAK_GB} GB of memory, measured on one Mac.
                On Linux nobody has measured it. Close large programs.
              </>
            )}{" "}
            <code>wavesmith stop</code> gives the memory back.
          </li>
          <li>
            <B>The music engine is busy or not answering.</B> If the line stays, type <code>wavesmith stop</code>, then{" "}
            <code>wavesmith start</code>. A song that was being made has to be forged again.
          </li>
          <li>
            <B>The page does not open, or it says it could not reach Wavesmith.</B> Type <code>wavesmith start</code>.
          </li>
          <li>
            <B>Setup did not finish, or something is missing.</B> Run the installer again, as described below.
          </li>
          <li>
            <B>Every song is the same short sample.</B> That is demo mode. See below.
          </li>
          <li>
            <B>Anything else.</B> Type <code>wavesmith doctor</code>. It checks this computer and prints a fix for each problem.
            If that does not help, <code>wavesmith logs</code> shows what happened last.
          </li>
        </Points>

        <h3 id="installer" className="mt-2 scroll-mt-20 font-semibold">
          Run the installer again
        </h3>
        {lines.mac ? null : (
          <p data-testid="guide-linux-engine">
            <B>On Linux, nobody has run the music engine yet.</B> Only the app was tried there, in demo mode, so making songs
            may not work. The installer says so too, and asks before it downloads the engine and its models. The other choice
            is a hosted music engine: a company makes the songs, with your own key, and you choose it in{" "}
            <To href="/settings">Settings</To>.
          </p>
        )}
        <p>
          The installer is what put Wavesmith and its models on this computer. To run it again, on the computer:
        </p>
        <Steps>
          <li>
            {lines.mac ? (
              <>
                Open Terminal: press Command and the space bar, type <code>Terminal</code>, and press Return.
              </>
            ) : (
              "Open a terminal window."
            )}
          </li>
          <li>
            {lines.folder ? "Paste this line and press Return:" : "In Wavesmith’s folder, type this line and press Return:"}
          </li>
        </Steps>
        <Line lines={lines} run={lines.installer} testId="guide-setup-command" />
        <p>
          If Wavesmith is running, the installer stops it and starts it again. While a song is being made it changes nothing, and
          says so. If it was not running, type <code>wavesmith start</code> at the end. If that command is not found, open a new
          Terminal window first.
        </p>
        <p>
          It is safe to run again, and it does not delete songs or models. It installs the tools and downloads the models that are
          missing, about 15 GB in two parts the first time, and builds {lines.mac ? "the menu bar app and the page" : "the page"} again. It also updates Wavesmith to the newest version, unless files in
          its folder were changed or it was downloaded as a ZIP file. If an earlier try failed, its setup page may still be open and keep Wavesmith from starting.
          Both wavesmith stop and the installer close that page.
        </p>
        <p>
          Run it also when Make it longer, Time the lyrics, Split into parts or Make a notes file does not work because a tool or a
          model is missing. The message then says that a tool is not installed or that an extra download is needed.
        </p>

        <h3 id="demo-mode" className="mt-2 scroll-mt-20 font-semibold">
          Leave demo mode
        </h3>
        <p>
          Demo mode lets you try the screens without the music engine. It makes no music: every song is the same short sample.
          The top of the page says Demo while it is on.
        </p>
        <p>
          It is on because of the line <code>MOCK_ENGINE=1</code> in a settings file named <code>.env</code> in Wavesmith’s
          folder. On the computer:
        </p>
        <Steps>
          <li className="min-w-0">
            {lines.folder
              ? "Paste this line in Terminal and press Return. "
              : "In Terminal, in Wavesmith’s folder, type this line and press Return. "}
            {lines.mac ? "It opens the file." : "It deletes that line from the file."}
            <div className="mt-2">
              <Line lines={lines} run={lines.mac ? "open -e .env" : "sed -i '/^MOCK_ENGINE=1$/d' .env"} testId="guide-leave-demo" />
            </div>
          </li>
          {lines.mac ? (
            <li>
              Delete the line <code>MOCK_ENGINE=1</code>, and save.
            </li>
          ) : null}
          <li>
            Type <code>wavesmith stop</code>, then <code>wavesmith start</code>.
          </li>
        </Steps>
        <p>
          If the music engine was never installed, run the installer again, as above. With a hosted music engine you do not need it.
        </p>
      </>
    ),
  },
];

export default async function GuidePage() {
  const all = sections(await linesFor());
  return (
    <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Guide</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight">How to use Wavesmith</h1>
      <p className="mt-2 text-muted-foreground">
        Describe a song and Wavesmith makes it, with a voice if you want one. Start with the first section. The rest can wait
        until you need it.
      </p>
      <p className="mt-4 rounded-lg border bg-card p-4 text-sm" data-testid="guide-pictures-note">
        The pictures show the real screens in demo mode, which plays a short sample instead of making music. The songs, the
        computer and the phone in them are examples. They are always in the standard dark look, whatever look you use. Press a
        picture to enlarge it.
      </p>

      <nav aria-label="On this page" className="mt-8">
        <h2 className="text-lg font-semibold">On this page</h2>
        <ol className="mt-2 grid gap-x-6 sm:grid-cols-2">
          {all.map(({ id, title }) => (
            <li key={id}>
              <a href={`#${id}`} className="inline-block py-1.5 underline underline-offset-4">
                {title}
              </a>
            </li>
          ))}
        </ol>
      </nav>

      {all.map(({ id, title, body }) => (
        <section key={id} id={id} aria-labelledby={`${id}-title`} className="mt-12 flex scroll-mt-20 flex-col gap-4" data-testid="guide-section">
          <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">
            {title}
          </h2>
          {body}
        </section>
      ))}
    </main>
  );
}
