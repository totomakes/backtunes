# BackTunes

**Harmonizing chaos.** BackTunes takes input from a whole room of people at once and uses
math and chords to turn it into one smooth, playable background tune.

Live at **[backtunes.burulabs.com](https://backtunes.burulabs.com)**

## Why it exists

Give 70 people an instrument at the same time and you get noise. Everyone is in a different
key, at a different speed, and nobody can hear what they added.

BackTunes fixes that with one rule:

> **Nobody plays notes. Everybody places dots. The math picks the notes.**

A guest scans a QR code and taps anywhere on an open field. There are no cells to
hit: the dot stays exactly where it was put. A beam of light crosses the field, and each dot
sounds as the beam passes it. **Left to right is time, bottom to top is pitch**, so a run of dots is
a melody, a run along the bottom is a bass line, and dots stacked on top of each other are a chord.
The app picks the exact pitch from the chord playing at that moment. There is no wrong place to
tap, so the more people join in, the fuller the music gets.

The result is background music that the people in the room are making together.

## How a night works

There is one room, and everyone in it is equal. There is no host. The home page shows the room live, and the room is at
**[backtunes.burulabs.com/play](https://backtunes.burulabs.com/play)**. Older links and QR codes lead there too. Put any computer on the speakers and join like everyone else.

1. Guests scan the **QR code** or open the link. No account, no app to install, any phone or computer. The music plays
   at once, or after one tap if the browser asks for it, with a mute button for each person.
2. A plain beat is always going, with no tune of its own: the melody comes from the room. Tap anywhere to add a dot, or drag across empty space to draw a melody: a line of dots follows your finger or mouse.
3. Anyone can **record two seconds of their voice** or **add a sound file**. It is tuned to the music, lands on the
   field by itself, and everyone hears it. Your own dots can be dragged anywhere, and their height picks the note.
4. The room holds **150 dots, split between the people in it**: alone you get all 150, three people get 50 each,
   fifty get 3 each. Past your share, a new dot replaces your oldest, so nobody takes over. At **150 dots** the room thins out to 50 within a few seconds. And whenever there are more than 25, the tide brings it back: a dot nobody has touched for 2 minutes (5 for a recorded sound) dims and goes, one every few seconds, until 25 are left. Recorded sounds go after 5 minutes even then. So the canvas stays readable and the music never stops.
5. **The room votes.** Vote for one of five genres and everyone sees the count. When half the people here want the same
   one, the music morphs into it. A vote that waits needs one vote fewer every 30 seconds, so even a lone vote wins in
   the end, and the button counts down to it. **Clear all** empties the canvas when half the room agrees.
6. Anyone can **record** the room on their own device: a one-minute loop that repeats seamlessly.

A built-in conductor does the rest, moving through grooves, lifts and breakdowns at a steady tempo. Everyone sees each
other's cursors move. On a computer the dancing tiger and QR code are beside the canvas. On a phone, **Invite** shows both.

## The math

| What goes wrong with 70 people | What the app does about it |
|---|---|
| Wrong notes | Height picks a *role* (root, fifth, melody tone), not a pitch. Pitches come from the current chord. |
| Clashing notes | No two pitches in the field may form a minor second or minor ninth, the two harshest intervals. A unit test checks this for every genre and chord. |
| Bad timing | Taps are pulled onto the beat, keeping a trace of each person's timing so it still feels human. |
| Mud | Four layers (bass, chords, melody, sparkle) each keep their own frequency range. |
| Too many notes at once | At most 8 notes at once per step: 1 bass, 2 chord (3 when there is room), 3 melody, 2 sparkle. |
| Non-stop notes | Each layer has a budget of hits per bar, spread out with a Euclidean rhythm. |
| Someone never being heard | When a layer is full, dots take turns from one loop to the next. A unit test checks that every dot gets played. |
| Getting too loud | Each voice is scaled by `1/√n`, then the mix goes through a compressor and limiter. |
| It gets repetitive | A conductor changes the section every 8 bars and varies the drums every bar. |
| Off-key voices | The app finds the voice in the recording and re-sings it on one steady note from the current chord, with two harmony notes behind it. The height of the dot picks which note, so dragging a voice up or down changes what it sings. |
| Noisy sounds | Applause, claps and hiss have no note to tune. They run through a loop as long as one vibration of the chord note, like a plucked string, until only that note and its harmonics are left. |

The code: [`field.ts`](src/audio/field.ts) (place to timing and height),
[`harmony.ts`](src/audio/harmony.ts) (height to pitch), [`scheduler.ts`](src/audio/scheduler.ts)
(who plays when), [`conductor.ts`](src/audio/conductor.ts) (how it evolves),
[`patches.ts`](src/audio/patches.ts) (instruments and drums), [`voice.ts`](src/audio/voice.ts)
(auto-tune) and [`engine.ts`](src/audio/engine.ts) (puts it all together).

## Built with

Next.js and Tone.js (Web Audio) on Vercel, with Supabase for everything shared. There is no server code of our own:
every rule of the room lives in the database. See [How Supabase runs the room](#how-supabase-runs-the-room).

## How Supabase runs the room

The browser only ever holds the public key, so the database is the referee. Everything a player may do is either
allowed by a row level security policy or done by a function that checks first. The whole schema is in
[`supabase/migrations`](supabase/migrations), in order.

### Supabase features used

BackTunes uses all five Supabase features. Each line links to the details below.

| Feature | Used for |
| --- | --- |
| **Database** (Postgres) | The whole game state and its rules: the room, players, every dot, recorded sounds and votes. The rules run inside Postgres as functions and triggers: each person's share of dots, the tide that clears old dots, genre and clear votes with their countdowns, and the song's shared clock. Row level security on every table decides who may read and change what. [Details](#the-tables) |
| **Auth** | An anonymous account for every guest the moment the page opens (`signInAnonymously`), with no email or password. That id is the player: it owns their dots, sounds and votes, and every policy and function checks it. [Details](#signing-in) |
| **Realtime** | A private Broadcast channel per room, open only to its players. It carries the dots themselves the moment someone taps, drags or removes one (so a dot shows on every other phone in a fraction of a second, before the database has even saved it), live cursors, and emoji reactions. [Details](#realtime) |
| **Storage** | The private `voice-clips` bucket: recorded voice notes and added sound files. Each person uploads only to their own folder, and others can play a sound only while its dot is on the canvas. [Details](#storage) |
| **Edge Functions** | `sweep-sounds`, run every hour by `pg_cron`: it finds voice notes and sound files that no dot plays any more and removes them through the Storage API, so the bucket only holds sounds someone can hear. (`supabase/functions/sweep-sounds`) |

### Signing in

Every guest gets an **anonymous account** the moment the page opens (`auth.signInAnonymously`), kept in the browser.
No email, no password. It gives each person a stable id, which is what the policies below check against.

### The tables

| Table | What it holds | Who can change it |
| --- | --- | --- |
| `rooms` | The one room: its genre, the song's clock, the full-room and tide state. | Only the functions below. |
| `players` | Who is in the room, their player number, when they were last seen, their cursor in a crowd. | Only `join_room` and `room_state`. |
| `dots` | Every dot: position, owner, optional sound, when it was placed and last moved. | Each person places, moves and removes their own. |
| `clips` | A recorded voice note or added sound: where the file is and its pitch. | Each person adds their own. |
| `votes` | One genre vote and one clear vote per person. | Nobody directly: only `vote()`. Not even readable. |

`room_hosts`, `room_keys` and `takes` are left from the time the room had a host. Nothing uses them any more, and the
host checks they feed now always say no.

### What the app calls

| Call | What it does |
| --- | --- |
| `join_room()` | Adds you to the one room (making it on a fresh install) and gives you a player number. |
| `room_state(room, seen, x, y)` | The heartbeat, every 4 seconds (slower in a big crowd). It says you are still here, saves your cursor in a crowd, settles the votes, runs the tide and the full-room thinning, and returns everything a screen needs: people, your share of dots, votes with their countdowns, the song's clock, cursors, the dots about to fade, and the dots themselves, but only if they changed since `seen`. Unchanged, the answer is about 300 bytes. |
| `vote(room, choice)` | A genre or `clear`. Voting for the same thing again takes the vote back. |
| `live_session()` | The live room for the home page, readable without signing in. |
| `dots` insert / update / delete | Placing, dragging and removing your own dots, straight to the table. Policies make sure they are yours. |
| `clips` insert, `voice-clips` upload / download | Saving and fetching recorded sounds. |

### Rules that live in the database

- **Your share of dots** (trigger `cap_dots`). The room holds 150 dots (`private.room_dots()`), split between the people
  here. Past your share, your oldest dot makes way for the new one.
- **A full room** (same trigger, and `room_state`). At 150 dots the room thins to 50, 15 a second, keeping everyone's
  newest dots first.
- **The tide** (`private.tide`, `tide_queue`). Above 25 dots, the dot left alone longest goes once it is 2 minutes old,
  one every 3 seconds at most. A recorded sound goes after 5 minutes, even below 25. The next few due are sent to
  screens so they dim first.
- **The clock of a dot** (trigger `stamp_moved`). `moved_at` is set by the database when a dot is placed or moved, so a
  phone cannot keep its own dots young.
- **Votes** (`private.vote_board`, `settle`). A genre needs half the people here, then one vote fewer every 12 seconds
  it waits, down to 1. Most votes win, then the oldest. No cooldown: a winner plays as soon as the change before it has
  landed on its bar line. Alone, it switches on the next bar. Clear all needs half the
  room, and a vote to clear is forgotten after 2 minutes. Only people seen in the last 100 seconds count, so someone
  leaving can tip a vote.
- **The song's clock** (`private.song_now`, `private.bpm`). A genre change is placed on a bar line at least 4 seconds
  ahead, and the tempo glides over 4 seconds. [`src/audio/song.ts`](src/audio/song.ts) does the same sum, so every
  device plays the same note at the same moment, and a test checks both agree on the tempos.
- **One room** (trigger `keep_main`). Nobody can make another room the main one.

### Row level security

Every table has it on. In short: you see the room you are in and its dots; you change only your own dots; you read
your own player row; votes are never readable; nobody changes the room or the genre directly. Functions that need more
run as `security definer` with an empty `search_path`, and check `is_player` first.

### Realtime

Each room has one **private Broadcast channel**, `peers:<room id>`. Policies on `realtime.messages` let only players of
that room join it. It carries two things:

- **`at`**: a player's cursor, a few times a second. Above 20 people cursors ride along with `room_state` instead, to
  stay inside the message limits.
- **`look`**: "something changed", sent after you place, move or remove dots (grouped every 0.4 s, so a drawn line is
  one message). Other screens then call `room_state` right away instead of waiting. Above 12 people this is skipped
  and the heartbeat is enough.

No database rows are streamed: the channel only says *when* to look, and `room_state` says *what* is there.

### Storage

- **`voice-clips`** (private). Voice notes and added sounds, as WAV, in a folder per person. You can upload only into
  your own folder. Anyone in the room can play a sound **while its dot is on the canvas** (`private.in_play`); once the
  dot is gone, only its owner can.
- **`takes`** is left from the host era and no longer used. Recordings stay on the device that made them.

### Watching it

The line at the foot of the canvas is a live console of this device's Supabase traffic: every request with its time
and size, the realtime messages, and what changed in the room. Tap it for the full log. It is built from the
client's own requests (no secret keys), so other people's actions show up as changes in the room.

### Changing it safely

- Each change is a new file in `supabase/migrations`, and most have an undo script in `supabase/rollback`.
- `npm run check:rules` builds a throwaway local Postgres with just enough of Supabase, runs every migration, undoes and
  redoes the last one, and checks about 60 rules: votes, the tide, the full room, who may read and change what.
- Before a change that touches data on the live project, the tables it affects are copied into a `backup_<date>_<name>`
  schema with row level security on and no access for the app.
- The numbers above (150, 50, 25, 2 and 5 minutes, 12 seconds) are each in one place in the SQL.

## Run it locally

```bash
npm install
cp .env.example .env.local   # add your Supabase URL and publishable key
npm run dev
npm test                     # the harmony, scheduling and voice math
npm run check:rules          # votes, limits and permissions, on a throwaway local Postgres
```

Open `/lab` to render every genre with 0, 10 and 70 random people and compare the mixes.
To set up your own Supabase project: `supabase link`, `supabase config push`, `supabase db push --remote`.

Database migrations are in [`supabase/migrations`](supabase/migrations).

## Progress

[PLAN.md](PLAN.md) has the original plan, what changed along the way and why, what is done, and the
known limits.

## Credits

Made by Roberto Burgos for Supabase Builder Day San Salvador, 10 December 2026, with Claude Code.
Instruments, grooves and mix settings follow a sound design document written with another AI model.
