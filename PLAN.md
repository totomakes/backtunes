# BackTunes — attack plan

A virtual group synthesizer. 70+ people in a room tap dots on a shared board from
their phones, and the room hears one coherent piece of background music instead of chaos.

Live at: `backtunes.burulabs.com` · Repo: `totomakes/backtunes` (public)

---

## 1. The core idea

**Nobody plays notes. Everybody places dots. The math picks the notes.**

A dot is not "C# at 440 Hz". A dot is *"step 7, height 3"*. The engine decides what
pitch height 3 means *right now*, based on the key, the scale and the chord of the
current bar. That single decision is what makes 70 random inputs sound good:
there is no wrong note available to tap.

### One speaker, many controllers

- **Stage** — one screen (laptop on the PA / projector). The only device that makes
  sound. Runs the clock, the groove and the synths. Shows the live board and the QR.
- **Phones** — controllers. They show the board, place dots, record voice notes.
  They make no room sound (optional quiet preview of your own dot in headphones/speaker).
- **Host** — the Stage operator's control panel (same device or a second phone):
  vibe, key, tempo, mute, clear, record.

Why: 70 phones can't be kept in sample-accurate sync over a venue network, and
phone speakers sound thin. One audio engine removes the whole sync problem.

---

## 2. The math that makes it sound nice

| Problem with 70 people | Rule in the engine |
|---|---|
| Wrong notes | Rows are **scale degrees** of a pentatonic scale in the host's key. No semitone clashes are possible. |
| Notes ignoring the harmony | A 4-bar **chord progression** runs underneath (e.g. vi–IV–I–V). Each bar, degrees are re-mapped to the nearest chord/scale tone, so the same dot follows the chords. |
| Sloppy timing | The board **is** the grid: 16 steps per bar. Everything is quantized by construction. Optional swing per vibe. |
| Too many notes at once (mud) | **Voice budget per step** (e.g. 6). Dots on the same cell merge into one louder, brighter note — agreement = emphasis. Excess voices are thinned by age. |
| Everything in the same register | Rows are split into **lanes** (bass / chords / lead / sparkle), each with its own synth, octave range and stereo position. |
| Loud, harsh sum | Per-lane gain scaling by `1/√n`, sidechain ducking against the kick, shared reverb + delay bus, master limiter. |
| One person dominating | **Max 10 dots per person.** The 11th replaces your oldest (FIFO). Enforced in the database, not the client. |
| Empty room sounds dead | The **base groove** (kick, hats, clap, bass, pad) always plays. The crowd adds on top of something that already sounds finished. |

### Vibes (host-directed presets)

A vibe is one JSON object: BPM, key, scale, progression, drum pattern, synth patches, FX.

- **Euphoric House** — 124 BPM, A minor, four-on-the-floor, supersaw pad, pluck lead *(MVP default)*
- **Lo-fi** — 82 BPM, swung, Rhodes-style keys, soft drums
- **Ambient** — 90 BPM, no kick, long reverb, slow attack
- **Afro House** — 120 BPM, syncopated percussion, marimba lead

Changing vibe never deletes dots — it re-interprets them. Same dots, new song.

---

## 3. Tech stack

| Layer | Choice | Why |
|---|---|---|
| App | Next.js (App Router) + TypeScript + Tailwind | Same as the other Burulabs apps; deploys to Vercel on every push |
| Audio | Tone.js (Web Audio) | Transport, synths, FX, recording in one library |
| Backend | Supabase (new project in **Burulabs-Gen**) | Anonymous auth, Postgres, Realtime, Storage |
| Realtime | Supabase Realtime: DB changes for dots, Broadcast for playhead/host state, Presence for the head-count | |
| Hosting | Vercel → `backtunes.burulabs.com` | |

### Routes

- `/` — landing + "start a room"
- `/stage/[code]` — the speaker screen: board, QR, visuals, audio engine
- `/host/[code]` — host controls
- `/j/[code]` — join (QR target) → the phone board

### Data model (first cut)

```
rooms    id, code, host_id, vibe, bpm, key, bars, status, created_at
dots     id, room_id, user_id, step, degree, lane, sample_id?, created_at
samples  id, room_id, user_id, storage_path, detected_hz, duration_ms
takes    id, room_id, storage_path, kind (full | loop), created_at
```

Row-level security: anyone in a room can read its dots; you can only insert/delete
your own; only `host_id` can update the room. A trigger deletes a user's oldest dot
when they pass 10.

---

## 4. Phases

Each phase ends with something pushed, deployed and usable. Commits go out continuously.

### Phase 0 — Foundations
- [x] Plan (this file)
- [ ] Public repo `backtunes`, pushed
- [ ] Next.js scaffold, Vercel project, `backtunes.burulabs.com`
- [ ] Supabase project in Burulabs-Gen, schema + RLS, env vars in Vercel

### Phase 1 — It sounds good alone *(the make-or-break phase)*
- [ ] Audio engine: transport, base groove, 4 lanes, FX chain, limiter
- [ ] Harmony engine: degree → pitch, chord-aware mapping, voice budget
- [ ] Local board on the Stage (no network): tap dots, hear them
- [ ] **Chaos test:** a bot fills the board with 700 random dots — it must still sound like music. Tune until it does.

### Phase 2 — Multiplayer
- [ ] Create room → code + QR
- [ ] QR join with anonymous auth, auto-assigned colour
- [ ] Phone board; dots sync to the Stage in real time
- [ ] 10-dot cap with FIFO replace
- [ ] Live head-count, playhead shown on phones

### Phase 3 — Host
- [ ] Vibe switcher, key, tempo
- [ ] Mute a lane, clear the board, kick a user, lock the board
- [ ] "Energy" macro (filter + density)

### Phase 4 — Record the beat
- [ ] **Take with intro + closing:** groove-only intro, crowd section, outro fade
- [ ] **1-minute loop** export
- [ ] Save to Storage, share/download link

### Phase 5 — Voice notes
- [ ] Hold-to-record (≤ 3 s) on any device
- [ ] Pitch detection, snap to the nearest scale tone, trim silence, normalise
- [ ] A voice note is a dot: the Stage plays it at its step, re-tuned per chord
- [ ] Costs one of your 10 dots

### Phase 6 — Stretch
- [ ] Double beats: double-time toggle and/or 32-step board
- [ ] Projector visuals reacting to the music
- [ ] Load test: 100 simulated phones

---

## 5. Risks to kill early

1. **Anonymous sign-in rate limit.** Supabase limits anonymous sign-ins per IP per hour (default 30).
   70 people on one venue Wi-Fi share one IP. → Raise the limit in project Auth settings
   before the event and verify with the load test.
2. **Realtime quotas.** 70–100 sockets and bursts of dot inserts must fit the plan's
   connection/message limits. → Throttle per client, batch on the Stage, load test.
3. **Browser audio unlock.** Audio needs a user tap to start; iPhones mute Web Audio with the
   silent switch. → Stage has a big "Start" button; run the Stage from a laptop.
4. **Voice notes across devices.** iOS Safari and Android record different formats.
   → Decode on the Stage via Web Audio (handles both); this is why voice is Phase 5, not Phase 1.
5. **Venue network.** If Wi-Fi is bad, phones fall back to cellular; the Stage needs a
   reliable connection (tethering as backup). The groove keeps playing offline.
6. **Griefing.** Anonymous + public QR. → 10-dot cap, host kick/lock, voice notes can be
   disabled by the host.

---

## 6. Assumptions (change any of these)

- Sound comes from the Stage only, not from each phone.
- One room at a time is enough for the MVP (the model supports many).
- No accounts, no names required — a colour identifies you.
- "Double beats" means double-time / a longer board — to be confirmed in Phase 6.
- Event date unknown — Phases 0–3 are the minimum to run a room live.
