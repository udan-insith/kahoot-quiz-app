# kahoot-quiz-app

## Run

1. Install Node.js 18 or newer (nodejs.org).
2. In this folder: `npm install` (first time only), then `npm start`.
3. Open the BIG SCREEN link printed in the terminal. Click the page once to enable sound.
4. Phones join by scanning the QR. Laptop and phones must be on the same Wi-Fi.
   Windows: when the firewall asks, click "Allow access".

## If phones cannot open the page

Office Wi-Fi often blocks device-to-device traffic. Either connect everyone to a mobile hotspot /
spare router, or host it online (for example a Render "Web Service": build `npm install`,
start `npm start`, add environment variable HOST_KEY=your-secret, then open
https://your-app.onrender.com/host?key=your-secret).
Uploaded images on free hosting may be lost after a restart, so upload them just before the game.

## Change things

- Questions: `questions.json` ("answer" is 1-4). Restart the server after editing.
- Background images: "Question images" button on the big screen.
- Laugh sound: put your own recording at `public/laugh.mp3` (replaces the built-in synthetic one).
