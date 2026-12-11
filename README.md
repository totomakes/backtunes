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

Only one room is open at a time. The home page shows it live, and anyone can join from there.

1. The host opens a **Stage** on a laptop plugged into the speakers. A plain beat starts, with no tune of its own:
   the melody comes from the room.
2. Guests scan the **QR code**. No account, no app to install, any phone.
3. Guests can also **record two seconds of their voice**. It is tuned to the music and lands
   on the field by itself. Any of your own dots can be dragged anywhere.
4. Each guest gets **10 dots**. The 11th replaces their oldest, so nobody takes over.
5. The host picks a genre and can add dots too. Everything else is automatic: a built-in
   conductor moves through grooves, lifts and breakdowns, always at a steady tempo.
6. The host **records** it: a full take with an intro and closing, or a one-minute loop.

The Stage plays through the room speakers. Guests also hear it on their own phone from
their first tap, with a mute button on the canvas. Headphones work best.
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

The code: [`field.ts`](src/audio/field.ts) (place to timing and height),
[`harmony.ts`](src/audio/harmony.ts) (height to pitch), [`scheduler.ts`](src/audio/scheduler.ts)
(who plays when) and [`conductor.ts`](src/audio/conductor.ts) (how it evolves).

## Built with

Next.js and Tone.js (Web Audio) on Vercel, with Supabase for everything shared:

- **Auth:** anonymous sign-in, so guests join from a QR code with no account.
- **Postgres:** rooms, players, dots and recordings. Triggers enforce the 10-dot limit, and functions
  handle joining, hosting and keeping to one open room.
- **Row Level Security:** people can only change their own dots, only hosts can run a room, and voice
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
```

Database migrations are in [`supabase/migrations`](supabase/migrations).

## Progress

[PLAN.md](PLAN.md) has the full build plan. Its checklist is updated with each push.
