# The recordings

Six real instruments, played by real people who gave their recordings away under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/): free for anyone, for anything, no permission needed. Credit isn't required either. It is deserved.

| File | Recording | Made by |
|---|---|---|
| `guitar.mp3` | [Spanish classical guitar](http://freepats.zenvoid.org/Guitar/acoustic-guitar.html) ([source](https://github.com/freepats/spanish-classical-guitar)) | Roberto, for the FreePats project |
| `electric.mp3` | [Electric Guitar FSBS, bridge pickup, distorted](http://freepats.zenvoid.org/ElectricGuitar/distorted-electric-guitar.html) ([source](https://github.com/freepats/electric-guitar-FSBS-dist1)) | the FreePats project |
| `bass.mp3` | [Finger Bass YR](http://freepats.zenvoid.org/ElectricGuitar/clean-electric-bass.html#BassYR) ([source](https://github.com/freepats/electric-bass-YR)) | Andrea Biasior, edited by Roberto for the FreePats project |
| `harp.mp3`, `violin.mp3` | [VSCO 2 Community Edition](http://vis.versilstudios.net/vsco-community.html) ([source](https://github.com/sgossner/VSCO-2-CE)) | Versilian Studios: recorded by Sam Gossner and Simon Dalzell, samples cut by Elan Hickler |
| `kalimba.mp3` | [Moozica Kalimba](https://github.com/NeoSoundFonts/SimonePiervergili-Kalimba) | Simone Piervergili, converted by Yingchun Soul |

The choir and the synth are not recordings. The browser makes them.

**How they were cut:** the cleanest take of each chosen note was trimmed to the instant it sounds, cleared of room noise and stray clicks, measured for pitch, matched in loudness to its neighbours, and laid end to end with silence between; the violin's pitch and level were also steadied, and a stretch of each of its notes was prepared to repeat without a seam.

**The high notes of the bass:** its recordings end at D♯2 (39). Played faster to reach higher, that note dies too soon and sounds like a toy, so the notes from G2 (43) up are not recordings. Each was made from a recorded one: taken apart into its overtones and the noise of the finger, and put together again at the higher pitch, with the ring and the brightness that the real notes lead up to. The ends of A1 (33) and C2 (36), which were recorded shorter than the others, were drawn out in the same way.

## `notes.json`

One entry per instrument. `gain` makes the instruments equally loud. `seconds` is the length of the file. `notes` lists what is in it, lowest first:

| Field | Meaning |
|---|---|
| `midi` | which note it is (60 is middle C) |
| `at` | when it sounds, in seconds from the start of the file. 3 ms of the recording's own lead-in come before it, so start playing at `at - 0.003` |
| `length` | seconds of sound from `at` on. It fades to silence by itself |
| `cents` | how far the recording is from perfect pitch, in hundredths of a semitone. Positive is sharp |
| `loop` | violin only: the stretch that can repeat for as long as the note is held, in seconds from the start of the file |

To play the note `wanted`, take the nearest one and play it at the speed `2 ** ((wanted - midi - cents / 100) / 12)`.
