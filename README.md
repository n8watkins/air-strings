# Air strings

Pinch the air with both hands, pull them apart, and a string stretches between them. The wider you pull, the higher it plays.

**Play it here: <https://n8watkins.github.io/air-strings/>**

It runs in a web browser with an ordinary webcam. Your video never leaves your device: the hand tracking runs on your own computer, and nothing is recorded or sent anywhere.

## How to play

1. Press **Turn on the camera** and hold both hands up.
2. **Pinch** thumb and index finger together on both hands. A string appears between them.
3. **Pull** your hands apart. You hear each note on the way, and wherever you stop, it sounds right.
4. **Pluck:** open one hand and swipe its index finger through the string. Slide the other hand to change the note.
5. Open both hands to let the string go.

Then try these:

- **Change instrument:** click one at the top, press 1 to 8, or reach up in the air, pinch its name and let go. There is a Spanish guitar, electric guitar, bass, harp, violin, kalimba, choir and synth. The violin, choir and synth sing for as long as you hold the string.
- **Chords** turns the string into several, so that one swipe strums a whole chord.
- **Keep strings** leaves each string hanging in the air when you let go. Hang up a row of them and strum it like a harp. Pinch the end of one to move or retune it, and push its ends together to take it away. Backspace removes the last one, **Clear** removes them all.
- **Key** and **Scale** choose which notes the string can land on. Not sure? Pick a scale by its mood: moody, sunny, gritty, sad or happy. "No steps" lets the note slide freely, like a slide guitar.

Chords, Keep strings and Clear can be pinched in the air, too.

No camera? Drag the two drawn hands with the mouse or your fingers, and swipe across the string or tap it. On the keyboard, press Tab until there is a ring around a hand. Then the arrow keys pull the string and the space bar plucks it.

It works best in good light, on a computer, about an arm's length from the camera. If you play on a phone, lean it against something first: you need both hands.

## Run it yourself

There is nothing to install or build. In this folder, start any small web server:

```
python3 -m http.server 8000
```

and open <http://localhost:8000>. On Windows, type `py` instead of `python3`. (A double click on `index.html` won't do: browsers don't let a page load its parts straight from a folder.)

The link at the top is GitHub Pages, and it updates itself with every push to `main`. To put your own copy online for free, turn on Pages in your repository: **Settings → Pages → Deploy from a branch → main → Save**. On a free GitHub account the repository has to be public for that.

## How it is made

Plain HTML, CSS and JavaScript.

| File | What it does |
|---|---|
| `js/hands.js`, `js/hand-worker.js` | Find the hands in each camera picture |
| `js/pinch.js` | Turns those into two steady hands that are pinching or not |
| `js/strings.js` | The rules of the string: pulling, plucking, letting go, keeping |
| `js/music.js` | Keys, scales and chords |
| `js/sound.js` | The instruments |
| `js/stage.js` | Draws the camera picture and the strings |
| `js/hand-art.js`, `js/finishes.js` | The two drawn hands and the paint colours |
| `js/main.js` | Connects all of it to the page |

`npm test` checks the parts that can be checked without a camera. It needs Node 20 or newer.

## Credits

- Hand tracking: [MediaPipe](https://github.com/google-ai-edge/mediapipe) by Google, Apache License 2.0. The licence is in `vendor/mediapipe`.
- Recordings: the guitars, bass, harp, violin and kalimba are real instruments, recorded by people who gave the recordings away (CC0); the bass's high notes are made from its recorded low ones. They are listed in [`sounds/README.md`](sounds/README.md). The choir and synth are made in the browser.
- The drawn hands are traced from the [WebXR Input Profiles](https://github.com/immersive-web/webxr-input-profiles) hand model, MIT License, © 2019 Amazon. The licence is in `vendor/webxr-hand`.
- Typefaces: [Jost](https://github.com/indestructible-type/Jost) by Owen Earl and [Yesteryear](https://fonts.google.com/specimen/Yesteryear) by Astigmatic, SIL Open Font License. The licences are in `fonts`.
