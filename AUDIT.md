# BackTunes audit, 11 December 2026

What was checked: all the code (4,400 lines), the live database and its advisors, live load size and speed, how fast a
tap reaches another phone, and the room on phones and laptops. Upgrades are ranked by how much they change the night,
against the work they take.

## What is already strong

- The music cannot go wrong. Every tap lands on a chord note, crowds are capped at 8 voices per step, and loudness
  stays even however many people tap.
- The database is fast and safe. The heartbeat (`room_state`) averages 5 ms and answers in about 300 bytes when
  nothing changed. Every rule lives in Postgres with row level security, and about 60 rule checks run on every change.
- The page is light: 388 KB to load, ready in about 2 seconds on a good connection.

## Measured

| Thing | Now |
| --- | --- |
| Load | 388 KB (332 KB of it JavaScript), room ready in 2.2 s |
| Tap on one phone, dot on another (2 people) | about 1.0 s: 0.17 s to save, 0.4 s waiting to announce, 0.15 s waiting to read, 0.2 s to read |
| Same, above 12 people | 4 to 8 s: announcements switch off and screens wait for the next heartbeat |
| Heartbeat | 5 ms average in the database, 1.1 s at worst |
| Sound files | 8 in storage, 44 KB each as plain WAV. 5 of the 8 belong to no dot any more |
| Database leftovers | 7 backup schemas, the old host tables (`room_hosts`, `room_keys`, `takes`) and host policies still on `dots` and `clips` |

## Top 10 upgrades

1. **Send the dot itself over Realtime** (systems, fun). Today the channel only says "something changed", and every
   screen then asks the database. If the message carries the dot (id, x, y, sound), other screens draw and play it at
   once, and the heartbeat stays the source of truth. A tap would reach everyone in about 0.25 s instead of 1 s, and in
   a big room in well under a second instead of 4 to 8. This matters most at a real event. Messages from one phone
   should be grouped every 100 ms to stay inside the Realtime message limits.
2. **Keep the phone awake** (user experience). Nothing stops the screen from sleeping, and when it sleeps the music
   stops. The Wake Lock API keeps it on while the room is open. Small job, big difference at a party.
3. **More melody notes** (sound, fun). The melody lane has only 4 notes, so a drawn melody can only move between 4
   pitches. Raising it to 7 or 8 (the scale over about an octave and a half) would let a drawn line actually sing a
   tune. The no-clash rule in `harmony.ts` and its tests already cover it.
4. **Give each genre its own instruments** (sound). Only Cumbia has its own kit. House, Synthwave, Lo-Fi and Ambient
   share the same synths and the same drum pattern, so a genre vote changes less than people expect. Ideas: Lo-Fi with
   soft keys, a dusty snare and vinyl crackle; Synthwave with a gated snare and an arpeggio; Ambient with no drums and
   long pads; House with a piano stab.
5. **Room moments** (entertainment). Shared events everyone sees and hears together, run by the conductor that
   already picks sections every 8 bars:
   - "Drop in 4 bars": a countdown on every screen, the music pulls back, then the full beat lands.
   - Missions every minute or two: "fill the bass", "everyone on the left", "draw a staircase". When the room manages
     it, a fanfare and a burst on every screen.
   - Reactions: a tap on an emoji bursts on every screen, sent over the same channel.
6. **Changing chords** (sound). Each genre loops the same 4 chords forever. A second progression for breakdowns, and a
   key change when the genre changes, would make a long session feel like it is going somewhere.
7. **Feel your own tap** (user experience). A short vibration on Android when a dot lands, and a ring that flashes the
   moment your own dot sounds, so each person knows which part of the music is theirs. Tapping someone else's dot
   could show "Player 12".
8. **A 10-second first visit** (user experience). The first screen explains with words. A pulsing "tap here" spot,
   then "now drag a line", then "that is you playing", would teach by doing.
9. **Lighter sounds** (efficiency). Voice notes are saved as plain WAV. The same sound compressed (Opus) is about 5
   times smaller, so recordings reach other phones faster on event wifi.
10. **Tidy the backend** (systems). Delete the host-era tables and policies, the 7 backup schemas once they are no
    longer needed, and the unused index. Add the hourly Edge Function that deletes sound files whose dots are gone.
    That makes it 5 of 5 Supabase features, and the advisor list goes from about 80 notes to a handful.

## Smaller ideas

- **Install to home screen**: a web manifest so the room opens full screen like an app.
- **Share card**: the link preview is a fixed image. It could show the room's current dots and genre.
- **Leftover pages**: `/stage`, `/j` and `/lab` remain from earlier versions. They should be checked, then removed or
  linked.
- **Laptop layout**: the bottom bar has 5 buttons in a row. "Record 1-min loop" and "Add a sound file" could move into
  a menu, as on phones.
- **Busy room thinning**: when the room thins from 150 dots to 50, dots vanish fast. A short fade with a sound would
  make it feel like a planned moment rather than a loss.

## Suggested order

1, 2 and 10 first: they make the room feel instant and stable at an event, and finish the Supabase story.
Then 3, 4 and 6, which make the music richer. Then 5, 7 and 8, the fun layer, which builds on the faster channel from 1.

## Built on the `upgrades` branch

Everything above except short missions, plus the Cumbia rework and a bigger phone tiger.

- **Instant dots.** Taps, drags and removals go out over Realtime at once; the database stays the source of truth.
- **Cumbia.** Now leans toward "BAILE INoLVIDABLE": A minor on Fmaj7, Dm9, Am7 and E7, played by a salsa band. A piano montuno on the 2-3 clave, a tumbao bass held across the bar that steps aside when someone plays a bass dot, clave, bongo bell and conga tumbao, and melody dots that play a brass section with a second voice a third below.
- **A sound for each genre.** House, Synthwave, Lo-Fi and Ambient each have their own instruments, and breakdowns change chords. Levels sit within about 1 dB of each other at 10 people (they were 4 dB apart).
- **Longer melodies.** Seven notes per chord instead of four.
- **Reactions.** Five emojis anyone can send. (A drop countdown was tried and taken out.)
- **More harmonious.** Sparkle plays one close chord just above the melody instead of spreading up to 8 kHz, and two melody notes a tone apart never sound on the same step.
- **Feel your dot.** A short buzz on Android, a ring when your note sounds, and each new dot shows its player number for a moment.
- **First visit guide.** Tap here, then draw a line, then gone for good.
- **Screen stays awake** while the music plays.
- **Smaller voice files.** Ready but switched off: phones on the old version could not read them. Turn on `SAVE_MU_LAW` a day after the merge.
- **Backend tidy-up and hourly sound sweep.** Written and tested locally; applied only at merge.
