# Air strings

A web page where you pinch the air in front of a webcam, pull out a string and play it. README.md says how it plays and what each file does.

## Getting changes live

GitHub Pages serves the `main` branch at <https://n8watkins.github.io/air-strings/>. **A push to `main` updates the site**, usually within a minute or two. There is no build step and nothing to deploy by hand.

So when a change is finished: run the tests, look at the page, then push it to `main`. No pull request unless one is asked for. Work left on another branch does not reach the site.

If the site gives a 404, Pages is probably off. Only the owner can turn it on: Settings → Pages → Deploy from a branch → `main`, `/ (root)` → Save.

## Working on it

- There is nothing to install. Serve the folder with `python3 -m http.server 8000` and open <http://localhost:8000>. A camera needs `localhost` or https.
- Run the tests with `node --test` from the top folder. `node --test tests/` fails on some versions of Node.
- The tests do not cover the page itself (`index.html`, `css/`, `js/main.js`, `js/stage.js`). Check those in a browser, on a laptop size and a phone size.
- Use relative paths only (`js/main.js`, not `/js/main.js`): the site lives in a subfolder.
- Load nothing from other hosts. Fonts, sounds and the hand tracking are all in this repository, and the page promises that video never leaves the device.
- Keep MediaPipe at 0.10.35: later versions report usage to Google. Its model is stored as `.json` because some hosts refuse `.task` files.
- Keep `.nojekyll`, or GitHub may leave files out.
- This repository is public: no names, e-mail addresses, keys or private links.
