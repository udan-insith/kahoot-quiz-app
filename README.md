# kahoot-quiz-app

# Office Quiz on Netlify

Needs Node.js 20 or newer and a free Netlify account. Run these inside this folder.

    npm install
    npx netlify-cli login
    npx netlify-cli deploy --prod          (first time: choose "create and configure a new project")
    npx netlify-cli env:set HOST_KEY choose-your-own-secret
    npx netlify-cli deploy --prod          (again, so the key takes effect)

Big screen : https://YOUR-SITE.netlify.app/host?key=choose-your-own-secret
Phones : scan the QR code

Do not use drag-and-drop (Netlify Drop): it does not deploy the functions.

Laugh sound : put your recording at public/laugh.mp3 and deploy again.
Questions : netlify/questions.mjs, then deploy again.
Images : "Question images" button on the big screen.

Keep the big screen tab open and visible during the game. It works out the ranks and ends the game.
