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

There is one room, and everyone plays in it. The home page shows it live, and every link or QR code leads there.
Only the host can open the Stage. To host from another device, use **Copy host link** on the Stage and keep it private.

1. The host opens a **Stage** on a laptop plugged into the speakers. A plain beat starts, with no tune of its own:
   the melody comes from the room.
2. Guests scan the **QR code**. No account, no app to install, any phone.
3. Guests can also **record two seconds of their voice**. It is tuned to the music and lands
   on the field by itself. Any of your own dots can be dragged anywhere.
4. Each guest gets **up to 10 dots**, fewer when more than 50 people share the room. One more replaces their oldest,
   so nobody takes over. At **500 dots** the room thins out to 50 over half a minute, and then fills up again.
5. The host can **add sounds**: record a voice, choose audio files or drop them on the canvas. Any sound is tuned to
   the music, and its height on the canvas picks the note. A search box opens MyInstants to find some.
6. The host picks one of five genres, can add dots too, and can move anyone's. Everything else is automatic: a built-in
   conductor moves through grooves, lifts and breakdowns, always at a steady tempo.
7. The host **records** it: a full take with an intro and closing, or a one-minute loop.

A room never stops: the Stage has no stop or mute button. Everyone who joins hears the music too, at once or after
one tap if their browser asks for it, with a mute button of their own. Headphones work best. On a computer, guests
see the same screen as the Stage, with the dancing tiger and the QR code. On a phone, **Invite** shows both.
Everyone sees each other's cursors move as they join and tap.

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

Next.js and Tone.js (Web Audio) on Vercel, with Supabase for everything shared:

- **Auth:** anonymous sign-in, so guests join from a QR code with no account.
- **Postgres:** rooms, players, dots and recordings. Triggers enforce the dot limits, and functions
  handle joining, hosting and keeping to one open room.
- **Row Level Security:** guests can only change their own dots, only the host can run the room, and voice
  recordings are readable only by their owner and the host.
- **Realtime:** private Broadcast channels carry taps, live cursors, the beat position and the crowd.
  A database trigger sends each tap to the Stage.
- **Storage:** private voice notes, and recorded takes with share links.

## Run it locally

```bash
npm install
cp .env.example .env.local   # add your Supabase URL and publishable key
npm run dev
npm test                     # the harmony, scheduling and voice math
npm run check:backend        # the live database rules, with real anonymous users. Needs no open room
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
