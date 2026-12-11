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

Next.js and Tone.js (Web Audio) on Vercel, with Supabase for everything shared:

- **Auth:** anonymous sign-in, so guests join from a QR code with no account.
- **Postgres:** rooms, players, dots and recordings. Triggers enforce the dot limits, and functions
  handle joining, counting votes and keeping to one room.
- **Row Level Security:** people can only change their own dots, nobody can change the room alone, and a sound
  can be played only by people in the room, while it is on the canvas.
- **Realtime:** private Broadcast channels carry live cursors and say when something changed. Each device then reads
  the room, and works out the position of the song from the server's clock.
- **Storage:** voice notes and added sounds.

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
