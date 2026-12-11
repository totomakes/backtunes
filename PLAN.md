# BackTunes — build plan

A virtual group synthesizer. 70+ people in a room tap dots on a shared board from their
phones (or drop a short voice note), and the room hears one coherent piece of background
music instead of chaos.

- Live at: `backtunes.burulabs.com`
- Repo: `totomakes/backtunes` (public)
- Backend: a new Supabase project in the **Burulabs-Gen** organization

This file is the plan the app was built from. Sections 1-9 are the original plan; **section 10 lists
everything that changed and wins wherever they disagree. Within section 10, "No more hosts" wins.**

---

## 0. How to work on this (read first)

- **Push continuously.** Small commits straight to `main`, each one deployable. Vercel
  deploys every push. Tick the checkboxes in section 8 in the same commit as the work.
- **Comment the math.** The harmony and scheduling code is the product; every rule in
  sections 3–5 should be findable in the code by name.
- **Phase order is fixed.** Do not start multiplayer before Phase 1's chaos test passes.
  If it doesn't sound good alone, networking won't fix it.
- **No native browser dialogs** (`alert`, `confirm`, `prompt`) — all UI is in-app.
- **Never commit secrets.** Only the Supabase URL and publishable (anon) key reach the
  client; everything else lives in Vercel env vars.
- **Verify in a browser** before calling a phase done — at phone width (375 px) for the
  phone board and at desktop/projector width for the Stage.

---

## 1. Product in one page

### The core idea

**Nobody plays notes. Everybody places dots. The math picks the notes.**

A dot is not "C♯ at 440 Hz". A dot is *"step 7, row 3"*. The engine decides what pitch
row 3 means *right now*, from the vibe's key and the chord of the current bar. There is
no wrong note available to tap.

### Three roles

| Role | Device | Does |
|---|---|---|
| **Stage** | One laptop on the PA / projector | The **only** device that makes room sound. Runs the clock, base groove, synths, voice samples, recording. Shows the live board, QR and visuals. |
| **Phone** | Every guest, any device | Shows the board, places dots, records voice notes. Silent to the room; may quietly preview its own dot. |
| **Host** | Stage operator (same laptop or a phone) | Vibe, tempo, mute lanes, clear, lock, kick, record. |

**Decision: one speaker.** Running the audio engine on every phone (as the SonicCanvas
notes implied, with "sub-100 ms sync") was rejected: 100 ms is an audible flam, and 70
phone speakers slightly out of time is exactly the chaos this app exists to remove.

### Requirements from the brief

- [x] Join by QR, anonymous auth, no account, any device
- [x] Tap a board to add tunes/chords
- [x] **Max 10 dots per person**, then the oldest is replaced
- [x] Always-on **base groove**; "euphoric house" by default, other vibes chosen by the host
- [x] Math harmonizes all inputs so it sounds good with 70+ people
- [x] **Auto-tuned voice notes** from any device
- [x] **Record the beat**: a take with intro + closing, or a 1-minute loop
- Dropped: ability to scale to **double beats**. Tried, but the speed change made dots sound wrong.

---

## 2. Tech stack

| Layer | Choice |
|---|---|
| App | Next.js (App Router) + TypeScript + Tailwind, deployed on Vercel |
| Audio | Tone.js on Web Audio (Transport, synths, sampler, FX, recorder). All audio code is client-only. |
| Board rendering | `<canvas>`, HiDPI, 60 fps on the Stage; DOM/canvas on phones |
| Auth | Supabase anonymous sign-in |
| Data | Supabase Postgres + RLS (dots are rows — the source of truth) |
| Realtime | Supabase Realtime: **Postgres changes** for dots, **Broadcast** for playhead/host state and instant tap feedback, **Presence** for head-count |
| Files | Supabase Storage: `voice-clips`, `takes` buckets |
| QR | `qrcode` package |

Rejected from the SonicCanvas notes:
- **Broadcast-only sync** — late joiners would see an empty board and the 10-dot cap could
  not be enforced. Dots are persisted; Broadcast is only an optimistic fast path.
- **LAN mode via the Vite dev server + self-signed HTTPS** — unusable for 70 guests.
- **`ai-harmony-fill` Edge Function** — a Euclidean rhythm needs no server. It becomes a
  Stage-side "fill" feature (section 5).

### Routes

| Route | Purpose |
|---|---|
| `/` | Landing + "Start a room" |
| `/stage/[code]` | Speaker screen: audio engine, board, QR, visuals |
| `/host/[code]` | Host controls |
| `/j/[code]` | QR target → phone board |

### Suggested layout

```
src/
  app/                      routes above
  audio/
    harmony.ts              keys, chords, progressions, row → pitch   (pure, unit-tested)
    scheduler.ts            per-step voice selection, caps, rotation  (pure, unit-tested)
    engine.ts               Tone.js graph: groove, lanes, FX, master
    vibes.ts                vibe presets (data only)
    voice.ts                trim, normalise, YIN, auto-tune ratio
    recorder.ts             take with intro/closing, 1-min loop
  board/                    grid model, canvas renderer, touch handling
  lib/
    supabase.ts             client, anon auth
    sync.ts                 dots subscribe/insert, broadcast, presence
supabase/migrations/        schema, RLS, triggers, buckets
scripts/loadtest.ts         N simulated phones
```

---

## 3. The board

- **16 steps** per bar (x axis), **12 rows** (y axis). One bar loops by default.
- Rows are grouped into four **lanes**, top to bottom. A dot = `(step, row)`; the row
  decides the lane.

| Lane | Rows | Share of height | Register | Max voices / step | Sound | Role |
|---|:-:|:-:|---|:-:|---|---|
| **Sparkle** | 3 | ~24% | 2–8 kHz | 2 | FM bell / chime; percussive voice chops | Glitter |
| **Lead** | 4 | ~32% | 500 Hz–2 kHz | 3 | Pluck; melodic voice notes | Melody |
| **Pad** | 3 | ~23% | 200–600 Hz | 2 | Detuned saw chord tones | Harmony |
| **Bass** | 2 | ~21% | 60–180 Hz | 1 | Sub / house bass | Anchor |

Lanes are colour-banded on the board so people can see what they are adding to.
Registers do not overlap — this is what keeps the mix from turning to mud.

### Row → pitch (per bar)

Each bar has one chord from the vibe's progression. For the current chord:

- **Bass** rows (low → high): root, 5th
- **Pad** rows: 3rd, 5th, 7th
- **Lead** rows: ascending tones from the chord plus the key's pentatonic scale, snapped
  so no row is a semitone away from a chord tone
- **Sparkle** rows: root, 5th, 9th, two octaves up

The same dot therefore plays a different pitch each bar and always fits the chord.
Changing vibe never deletes dots; it re-interprets them.

---

## 4. Vibes

A vibe is one data object: BPM, key, 4-bar progression, drum pattern, swing, synth
patches, FX sends. The host switches vibe live; the change lands on the next bar.

| Vibe | BPM | Progression | Groove |
|---|:-:|---|---|
| **Euphoric House** *(default)* | 124 | Dm9 → B♭maj7 → Fmaj7 → C6 | Four-on-the-floor kick, off-beat hats, clap on 2 & 4, supersaw pad, sidechain pump |
| **Cyber Synthwave** | 112 | Am9 → Fmaj7 → Cmaj7 → G6 | Gated snare, arpeggiated bass |
| **Lo-Fi Chill** | 92 | Fmaj9 → Dm9 → B♭maj7 → C9 | Swung, soft kit, Rhodes-style keys |
| **Ambient Zen** | 84 | Cmaj9 → D6/C → Em7 → Bm7 | No kick, long reverb, slow attacks |

**Base groove:** drums + a bass line + a pad always play from the vibe, even with zero
dots. The crowd adds on top of something that already sounds finished.

---

## 5. The math that makes 70 people sound good

### Scheduler (runs on the Stage, once per 16th-note step)

1. Collect every dot on this step, grouped by lane.
2. **Merge duplicates:** dots on the same cell become one voice; more dots on a cell =
   higher velocity and brighter filter (agreement = emphasis).
3. **Apply the lane cap** (1 bass + 2 pad + 3 lead + 2 sparkle = **8 voices max per step**).
4. **Fair rotation on overflow:** when a lane has more distinct cells than its cap, choose
   which ones play by rotating deterministically with `barIndex`, so over consecutive bars
   everyone is heard. Voice notes and human dots outrank fill/bot dots.
5. **Equal-power gain:** `g_voice = g_lane / √max(1, N_triggered)`.

`harmony.ts` and `scheduler.ts` are pure functions with unit tests — no audio needed to
verify them.

### Master bus

`lanes → high-pass 32 Hz → reverb send + dotted-8th delay send → compressor
(−14 dB threshold, 6:1) → limiter → master gain → FFT analyser (visuals) → output`

Plus sidechain ducking of pad/lead/bass against the kick in vibes that have one.

### Fill (optional helper)

When the room is quiet, the host can enable a **Euclidean counter-rhythm fill**: the
Stage generates ghost dots in under-used lanes. Fill dots have the lowest priority and
yield as soon as humans fill the lane. No server call.

### Fairness

**Max 10 dots per person.** The 11th replaces that user's oldest dot (FIFO). Enforced by
a database trigger, not the client. Tapping your own dot removes it.

---

## 6. Voice notes

Hold to record (≤ 2.2 s) or upload a short clip. Processing happens on the phone before
upload, and the Stage plays the result. A voice note is a dot and costs one of your 10.

1. **Trim & normalise:** strip leading/trailing audio below 0.015 RMS, normalise peak to
   0.85, apply an 18 ms Hann fade in/out to prevent clicks.
2. **Pitch detection (YIN):** on the highest-RMS 2048-sample window, search 75–950 Hz
   using the cumulative mean normalised difference with parabolic interpolation.
3. **Classify:**
   - confidence ≥ 0.45 → **melodic** → Lead lane
   - confidence < 0.45 → **percussive** (clap, "tss", beatbox) → Sparkle lane, high-passed,
     no re-tuning
4. **Auto-tune by octave-folded resampling:** for detected `f0` and the bar's target tone
   `f_target`, fold `f_target` by octaves so the playback ratio stays near natural
   (aim for 0.67–1.5), then `r = clamp(f_folded / f0, 0.55, 1.85)`; play the clip at
   rate `r`. Recomputed per bar, so the voice follows the chords.
5. **Shimmer:** a −9 dB triangle tone at `f_target` under each melodic clip glues it to
   the chord.

Store the processed clip (mono, short, compressed) in `voice-clips` with `f0` and
`confidence` in the row. The Stage decodes with Web Audio `decodeAudioData`, which handles
both iOS (AAC/MP4) and Android/desktop (WebM/Opus) recordings.

---

## 7. Data model and security

```
rooms    id, code (short, unique), host_id, vibe, bpm, bars, double_time,
         locked, voice_enabled, fill_enabled, muted_lanes[], created_at
dots     id, room_id, user_id, step, row, clip_id?, created_at
clips    id, room_id, user_id, storage_path, f0_hz, confidence, duration_ms, created_at
takes    id, room_id, storage_path, kind ('full' | 'loop'), created_at
bans     room_id, user_id
```

RLS and triggers:
- Anyone signed in (anonymously) can read a room's row, dots and clips.
- You can insert/delete only your own dots and clips; inserts are refused when the room
  is `locked` or you are in `bans`.
- Only `host_id` can update the room, delete other people's dots, or write `bans`/`takes`.
- Trigger on `dots` insert: if the user now has more than 10 dots in the room, delete
  their oldest.
- Unique `(room_id, user_id, step, row)`; `step` 0–31, `row` 0–11 checked.
- Storage: users write only under their own `room/user/` prefix; size and MIME limits on
  `voice-clips`.

Realtime channel per room:
- **Postgres changes** on `dots` and `rooms` → the Stage and phones stay in sync; late
  joiners load current rows first.
- **Broadcast** `tap` (optimistic dot, for instant feedback on the Stage) and `clock`
  (bar index + timestamp from the Stage once per bar, so phones can animate a playhead).
- **Presence** → live head-count on the Stage.

Phones throttle dot writes (e.g. ≥ 150 ms apart).

---

## 8. Phases

Each phase ends pushed, deployed and usable.

### Phase 0 — Foundations
- [x] Plan
- [x] Public repo `totomakes/backtunes`
- [x] Next.js scaffold, first deploy
- [x] Vercel project linked to the repo; domain `backtunes.burulabs.com`
- [x] Supabase project in Burulabs-Gen; anonymous sign-ins enabled; env vars in Vercel
- [x] Migration: schema, RLS, triggers, buckets

### Phase 1 — It sounds good alone *(make-or-break)*
- [x] `harmony.ts` + `scheduler.ts` with unit tests
- [x] Engine: transport, Euphoric House base groove, four lanes, FX, master bus
- [x] Stage board, local only (no network): tap dots, hear them, see the playhead
- [x] Start button that unlocks audio (set `navigator.audioSession.type = 'playback'`
      where available, resume the context inside the tap)
- [x] **Chaos test:** a "simulate 70 players" button fills the board with 700 random
      dots. It must still sound like music. Tune caps, gains and patches until it does.

### Phase 2 — Multiplayer
- [x] Start a room → code + QR on the Stage
- [x] `/j/[code]`: anonymous sign-in, auto-assigned colour, phone board
- [x] Dots sync to the Stage in real time; late joiners see the full board
- [x] 10-dot cap with FIFO replace; "x / 10" counter on the phone
- [x] Head-count (through a heartbeat, see section 10); playhead on phones
- [ ] `scripts/loadtest.ts`: 100 simulated phones joining and tapping. **Not done: the app has not been
      tested with 70 real connections.**

### Phase 3 — Host
- [x] Genre switcher (five genres). Tempo control dropped on purpose
- [x] Clear the board. Mute, lock and kick were dropped to keep the host screen simple
- Dropped: fill toggle. Four starter notes play until people add dots

### Phase 4 — Record the beat
- [x] **Full take:** groove-only intro (4 bars, filter opening) → crowd section →
      closing (4 bars, elements drop out, reverb tail)
- [x] **1-minute loop:** bar-aligned so it loops seamlessly
- [x] Save to `takes`, download/share link on the Stage

### Phase 5 — Voice notes
- [x] Record on the phone, with clear microphone permission steps
- [ ] Upload an audio file instead of recording
- [x] `voice.ts`: trim, normalise, YIN, classify, with unit tests on fixture audio
- [x] Stage sampler: per-bar auto-tune ratio, shimmer, percussive routing
- Dropped: host toggle to disable voice notes

### Phase 6 — Stretch
- Dropped: double beats (see section 1)
- [x] Projector visuals: FFT spectrum, ripples when a dot fires, arcs between consonant notes
- [x] One open room at a time, freed when the host leaves
- [ ] Automatic deletion of old rooms and voice recordings

Phases 0–3 are the minimum to run a room live. Voice notes are the first thing to cut if
time is short.

---

## 9. Risks to kill early

1. **Anonymous sign-in rate limit.** Supabase limits anonymous sign-ins per IP per hour
   (default believed to be 30 — confirm in the project's Auth rate-limit settings).
   70 people on one venue Wi-Fi share an IP. Raise the limit before the event and prove it
   with the load test.
2. **Realtime quotas.** 100 sockets and bursts of inserts must fit the plan's connection
   and message limits. Throttle per client; check with the load test.
3. **Audio unlock.** Browsers need a tap to start audio; iPhones mute Web Audio with the
   silent switch. Run the Stage from a laptop with a visible Start button.
4. **Microphone access.** Needs HTTPS and a permission prompt; some in-app browsers (QR
   scanners, Instagram) block it. Detect and show "open in Safari/Chrome".
5. **Venue network.** Phones can fall back to cellular; the Stage needs a reliable
   connection (tethering as backup). The base groove must keep playing if the socket drops,
   and the Stage must resubscribe and reload dots on reconnect.
6. **Griefing.** Anonymous + public QR: 10-dot cap, lock, kick/ban, voice toggle, clip
   length and size limits.
7. **Stage tab throttling.** A backgrounded tab throttles timers. Schedule audio ahead
   with the Tone Transport (not `setTimeout`), keep the Stage tab focused, request a wake lock.

---

## 10. Changes made while building

- **Live feed.** The Free plan allows 100 realtime messages per second. Sending every tap to
  every phone would pass that with a few taps per second. A database trigger now sends each
  dot to the Stage only, and the Stage sends phones one merged snapshot on a timer.
- **Head-count** uses a heartbeat in the `players` table instead of Presence, which allows
  only 20 messages per second on the Free plan.
- **Hit budget.** A voice cap alone let a full board play on all 16 steps, which drones. Each
  layer also has a maximum number of hits per bar, spread with a Euclidean rhythm.
- **Fresh taps first.** A new dot skips the rotation for two loops, so people hear their tap.
- **True auto-tune.** Voice notes are flattened to one steady pitch before being re-tuned.
  Changing playback speed alone would keep every wobble in the voice.
- **Voice clips are uploaded as WAV**, converted on the phone, so the Stage never has to
  decode iPhone or Android recording formats.

### Changed by Roberto after the first version (these override sections 1, 3, 4, 5 and 8)

- **No grid, but linear.** The board is an open field and dots keep their free position. Left to
  right is time, bottom to top is pitch, so people can build sequences, bass lines and chords
  (`src/audio/field.ts`). A radial version was tried and dropped: sequences were hard to read.
- **Bass has three notes** (root, fifth, octave) and the chord layer can play all three of its notes.
- **The host only picks a genre.** No tempo, volume, mute, double-time, step or fill controls.
  `src/audio/conductor.ts` varies all of that automatically.
- **The base has no melody.** Drums only. The tune comes from dots.
- **No sudden tempo changes.** Beam speed is constant; changing genre glides to the new tempo.
- **Phones play the music too**, from the first tap, with a mute button on the canvas. Same engine, same dots,
  aligned to the Stage's position. This replaces "the Stage is the only speaker" in section 1.
- **The host can drag anyone's dot** on the Stage.
- **Voices sing in harmony:** the voice is cut out of the recording, then sung on its note with two
  harmony notes behind it. The phone goes quiet while its microphone is open.
- **One room, for good.** Every link and QR code leads to it, whatever code it carries, and nobody can make a
  second one (`single_room.sql`). Only its hosts can open the Stage. **Copy host link** on the Stage gives a private
  link that makes another device a host.
- **An open room always plays.** The Stage starts its sound by itself. The host has no stop or mute button.
  If the browser wants a tap, the song keeps its own clock, so phones go on playing.
- **A room holds 150 dots, shared by the people in it** (150 divided by the people here; `room_150.sql`, which
  replaced 500: past about 100 dots the canvas stopped being readable). The size is `private.room_dots()`. It used to be
  10 each at most, which left a small room nearly empty. At 150 the room removes the oldest,
  15 a second, until 50 are left: everyone's newest first. Dots placed meanwhile stay. Each new dot then replaces
  the longest-living of those 50, so everyone gets a turn, and the room grows again once they are all replaced.
  The rules live in the database (`full_room.sql`); `src/lib/fullRoom.ts` repeats them for the pretend crowd.
- **Joining means hearing it.** A guest's music starts by itself, or after one tap where the browser insists. Only
  they can mute it. See `useListen.ts`.
- **Without a Stage the room goes on.** Players read dots and the head count from the database, send each other their
  cursors, and play one song that follows the clock on the wall (`usePeers.ts`). When a Stage is back, they follow it.
- **The host can add sounds:** record a voice, choose a file, or drop files on the canvas. The first 4 seconds
  are kept (`useSamples.ts`, `clips.ts`).
- **Every sound is tuned, also the noisy ones.** A clear pitch is re-sung on the chord like a voice. Anything else
  goes through a resonator at the chord note (`ringAt` in `voice.ts`). Before this, claps and noise ignored their height.
- **Guests see the Stage's screen:** on a computer the side panel with the tiger and QR code, on a phone the tiger
  in the header and an Invite button with the QR code and a share link (`Invite.tsx`).
- **The home page shows the open room** with a join button.
- **Live cursors.** Phones send theirs to the Stage only; it sends one merged list to everyone,
  paced to the plan's message limit (`NEXT_PUBLIC_REALTIME_BUDGET`).
- **Voice notes place themselves** just ahead of the beam, and any own dot can be dragged.
- **The host can place dots** from the Stage, and can add 10 pretend people who tap at random.
- **The field fills the window** at every size. Dots stay round and in proportion.
- Removed with the old controls: host remote, player list and kick. The database still supports
  banning a player and locking a room if they are needed again.

- **The sound follows two documents written by another model** (the SonicCanvas replication spec and
  `AUDIO_SYSTEM.md`): instruments, grooves, effects and Cumbia. Files say so where it applies. Its
  "Mario" demo riff was left out, since the tune is not ours to publish.
- **A tiger dances on the beat** above the QR code (`src/components/Dancer.tsx`).
- **Share cards** for the home page and for room links, drawn in `scripts/social-cards.html`.
- **The home page explains how it works** and how Supabase is used.

### No more hosts (overrides everything above about the Stage and the host)

- **Everyone is a player, on one screen, at `/play`** (`src/app/play/Room.tsx`). The room has no code in its address any
  more; old `/j/CODE` and `/stage/CODE` links and QR codes redirect there. The Stage, host links,
  pretend people, the beat switch and dragging other people's dots are gone.
- **Votes** (`votes` table, `vote()` and `private.settle()` in `no_hosts.sql`). One genre vote and one clear vote each;
  voting again takes it back. Half the people seen in the last 100 seconds is enough, so one of two, or two of three.
  Votes to clear are forgotten after two minutes. Genre votes need fewer the longer they wait (see Patient genre votes). Someone leaving can tip a vote.
- **The morph.** The winning genre starts on a bar line at least 4 seconds ahead, so every device has heard by then,
  and the tempo glides for 4 seconds. The database and `src/audio/song.ts` do the same sum; a test compares their tempos.
- **`room_state()`** is read by every device every 4 seconds, slower in a crowd. It carries people, votes, song and dots
  (only when they changed), and thins a full room. In rooms of up to 12, changes are also announced at once.
- **Everyone hears every sound**, so recordings are shared with the room while on the canvas. Sounds made before this
  change were promised to stay private, so others still hear those as plain notes.
- **Anyone can record** a 1-minute loop. The full take was dropped from the screen; the engine can still make one. It stays on their device; nothing is uploaded.

- **Draw a melody.** With a mouse, dragging across empty canvas lays a trail of dots at once. On a touch screen the
  finger must rest for 350 ms first (the first dot appears, phones that can buzz do), because new players slid their
  finger to aim and drew lines by accident; a quick slide still aims one dot. Dots are evenly spaced (up to 16 per
  stroke, and never more than your share). A short tap still adds one dot; dragging your own dot still moves it.
  Announcements to the room are grouped every 400 ms, so a stroke sends one message, not one per dot.
- **Supabase console.** Always on: one line at the foot of the canvas types out each request behind a blinking
  cursor, and loops through the recent ones when the room is quiet. Tapping it (or the backtick key) opens a live log
  of this device's requests: RPCs, table writes, storage, sign-in and realtime messages, with timing and size, plus
  what changed in the room. Other people's requests cannot be shown without a secret key, so their actions appear as
  room changes. No headers, tokens or query strings are kept. Response sizes are measured only while it is open.
- **Dots meter labelled.** The bar under the vote row now reads "Your dots N/limit".

- **Clear my dots.** Removes all of your own dots (recorded sounds too) after a second tap within 4 seconds. Next to
  Clear all on computers, in More on phones. Clear all still needs half the room.

- **The tide back to 25** (`tide.sql`). Above 25 dots, the dot left alone longest goes once it is 2 minutes old (5 for
  a recorded sound), at most one every 3 seconds, done by whoever's `room_state` comes first. Moving a dot starts its
  clock again; the clock (`moved_at`) is set by the database, so a phone cannot keep its dots young. `room_state` also
  sends `fading`: the next 5 due within 15 s, which screens dim over 12 s. Below 25 nothing goes, so the music never
  stops. The full-room rule (150, thinning to 50) stays as a safety net on top.

- **The tiger gets excited.** It always changes pose on each eighth note of the song clock, so it follows every
  genre's tempo. Past 70 dots it moves every 16th, then skips 2 and 3 poses a 16th as the room nears 150, and hops
  on each beat higher the busier it is, leaning side to side (`Dancer.tsx`, tested in `Dancer.test.ts`).

- **Patient genre votes** (`patient_votes.sql`). A genre vote needs half the room at first; every 30 s it waits,
  it needs one vote fewer, down to 1, so a lone vote wins in the end unless someone votes for something else. With
  several waiting, most votes win, then the oldest. 90 s between changes. `room_state` sends `needs` and `due` per
  genre, and each button counts down ("1/2 · 0:40"). Clear all still needs half the room, however long it waits.
- **Recorded sounds die too** (`sounds_expire.sql`): untouched for 5 minutes, a voice note or sound file goes even
  when the room is at 25 dots or fewer. Plain dots still stop at 25.

- **"N people have danced so far"** on the home page, next to Join and play: everyone who has ever joined, counted
  once (`live_session().played`, `played_count.sql`). It includes test visits.

## 11. Known limits

- Not tested with 70 real connections. Supabase Free allows 200 connections and 100 live messages per
  second, and the app slows cursors and snapshots to fit. Above 20 people, cursors come with each reading
  of the room instead, so they move every 4 to 8 seconds.
- Supabase pauses Free projects after about a week without use. Open the app before an event.
- Nobody can remove a person or someone else's dot. The room can only vote to clear the whole canvas.
- Half of two people is one, so in a nearly empty room one person decides alone. Clearing then asks twice.
- A lost connection counts as being here for 100 seconds, so votes can need slightly more than half for that long.
- Sounds stay stored after their dot is gone, though nobody else can fetch them any more.
- Recordings of the music live on the page until it closes. Download them to keep them.
