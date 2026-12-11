# BackTunes

**Harmonizing chaos.** BackTunes takes input from a whole room of people at once and uses
math and chords to turn it into one smooth, playable background tune.

Live at **[backtunes.burulabs.com](https://backtunes.burulabs.com)**

## Why it exists

Give 70 people an instrument at the same time and you get noise. Everyone is in a different
key, at a different speed, and nobody can hear what they added.

BackTunes fixes that with one rule:

> **Nobody plays notes. Everybody places dots. The math picks the notes.**

A guest scans a QR code, taps a few dots on a board, or records a two-second voice note. A dot
only says *where* it is: how far into the beat, and how high. The app decides which pitch that
means at this moment, based on the chord that is playing. There is no wrong note to tap, so the
more people join in, the fuller the music gets.

The result is background music that the people in the room are making together.

## How a night works

1. The host opens a **Stage** on a laptop plugged into the speakers. A house groove starts.
2. Guests scan the **QR code**. No account, no app to install, any phone.
3. Each guest gets **10 dots**. The 11th replaces their oldest, so nobody takes over.
4. The host steers: change the vibe, mute a layer, double the beat.
5. The host **records** it: a full take with an intro and closing, or a one-minute loop.

Only the Stage makes sound. Phones are controllers, because 70 phone speakers slightly out of
time would be the exact chaos this app is meant to remove.

## The math

| What goes wrong with 70 people | What the app does about it |
|---|---|
| Wrong notes | Every row of the board is a *role* (root, fifth, melody tone), not a pitch. Pitches come from the current chord. |
| Clashing notes | No two pitches on the board may form a minor second or minor ninth, the two harshest intervals. A unit test checks this for every vibe and chord. |
| Bad timing | The board is a 16-step grid, so every dot lands on the beat. |
| Mud | Four layers (bass, pad, lead, sparkle) each keep their own frequency range. |
| Too many notes at once | At most 8 voices per step: 1 bass, 2 pad, 3 lead, 2 sparkle. |
| Non-stop notes | Each layer has a budget of hits per bar, spread out with a Euclidean rhythm. |
| Someone never being heard | When a layer is full, dots take turns from one loop to the next. A unit test checks that every dot gets played. |
| Getting too loud | Each voice is scaled by `1/√n`, then the mix goes through a compressor and limiter. |
| Off-key voices | Voice notes are pitch-detected, flattened to a steady tone, then re-tuned to each chord. |

The code for this is in [`src/audio/harmony.ts`](src/audio/harmony.ts) and
[`src/audio/scheduler.ts`](src/audio/scheduler.ts).

## Built with

Next.js, Tone.js (Web Audio), Supabase (anonymous sign-in, Postgres, Realtime, Storage), Vercel.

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
