# Air strings

Pinch the air with both hands, pull them apart, and a string stretches between them. The wider you pull, the higher it plays.

It runs in a web browser with an ordinary webcam. Your video never leaves your device: the hand tracking runs on your own computer, and nothing is recorded or sent anywhere.

## How to play

1. Press **Turn on the camera** and hold both hands up.
2. **Pinch** thumb and finger together on both hands. A string appears between them.
3. **Pull** your hands apart. Every note you pass is played, and it always lands on a note that sounds right.
4. **Pluck:** open one hand and swipe that finger through the string, while the other hand slides to change the note.
5. Open both hands to let the string go.

Then try these:

- **Change instrument:** pick one at the top, press 1 to 8, or reach up and pinch its name in the air. There is a Spanish guitar, electric guitar, bass, harp, violin, kalimba, choir and synth. The violin, choir and synth sing for as long as you hold the string.
- **Chords** turns the string into six, strummed as a chord.
- **Keep strings** leaves each string hanging in the air when you let go. Hang up a row of them and strum it like a harp. Pinch the end of one to move or retune it, and push its ends together to take it away. Backspace removes the last one.
- **Key and scale** choose which notes the string can land on. "Slide" removes the steps, like a slide guitar.

No camera? Drag the two drawn hands with the mouse or a finger, and swipe across the string to pluck it.

It works best in good light, on a computer, about an arm's length from the camera.

## Run it yourself

There is nothing to install or build. In this folder, start any small web server:

```
python3 -m http.server 8000
```

and open <http://localhost:8000>. (Opening `index.html` directly won't work: browsers only give the camera to pages that come from a server.)

To put it online for free, turn on GitHub Pages for this repository: **Settings → Pages → Deploy from a branch → main**.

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
| `js/main.js` | Connects all of it to the page |

`npm test` checks the parts that can be checked without a camera. It needs Node 20 or newer.

## Credits

- Hand tracking: [MediaPipe](https://github.com/google-ai-edge/mediapipe) by Google, Apache License 2.0. The licence is in `vendor/mediapipe`.
- Recordings: the guitars, bass, harp, violin and kalimba are real instruments, recorded by people who gave the recordings away (CC0). They are listed in [`sounds/README.md`](sounds/README.md). The choir and synth are made in the browser.
- The drawn hands are traced from the [WebXR Input Profiles](https://github.com/immersive-web/webxr-input-profiles) hand model, MIT License, © 2019 Amazon. The licence is in `vendor/webxr-hand`.
- Typefaces: [Jost](https://github.com/indestructible-type/Jost) by Owen Earl and [Yesteryear](https://fonts.google.com/specimen/Yesteryear) by Astigmatic, SIL Open Font License. The licences are in `fonts`.
