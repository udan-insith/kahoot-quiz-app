# King & Queen WPS 2026

This feature adds two buttons to the existing authorized quiz host screen, visible in the lobby and after the quiz ends. It does not change quiz questions, game logic, player screens, quiz data, audio, existing styles, dependencies, or Netlify settings.

## Host workflow

1. Open your usual quiz host URL (`/host?key=YOUR_HOST_KEY`).
2. Choose **Queen WPS 2026** or **King WPS 2026**.
3. The voting page creates a draft round and generates a QR code. Add at least two names to the list. Remove a name if necessary.
4. Let participants scan the QR code with their phones. Early arrivals see a waiting screen.
5. Press **Open voting** to lock the names and allow phones to vote. Each browser can choose one name and confirm its vote once per round.
6. Watch the automatic vote count. Press **Close voting** to lock the ballots, then **Reveal winner** to show the result. A single winner gets a crown and animated confetti on the host and phone screens. A tie or zero votes is explicitly indicated rather than assigning a random winner.
7. Switch categories with the tabs or return to the quiz. Use **New voting round** only if you intend to discard the current ballot and issue a new QR code.

## Data & deployment

- Uses the existing `HOST_KEY`, `@netlify/blobs` and `qrcode` dependencies.
- Royal voting is stored separately in a deployment-scoped Blob store (`wps-royal-voting-2026`). Deploy previews do not share royal voting data with production. A new deploy has a fresh voting store; don't redeploy during an event. Old voting rounds are not archived when the host starts a new round.
- A conditional ETag write makes the vote/close transition atomic. A retry after contention is safe; a failed request can be retried from the voting device.
- Anonymous browser IDs are stored locally; the server uses their hashes to deduplicate votes. This discourages accidental duplicate votes, but does not establish a person's identity, or prevent intentional use of multiple browsers/devices or cleared storage.
- Keep the host URL/key private. The generated public QR link does not include it.
- If a preview does not have the existing `HOST_KEY` environment variable, configure that variable for the preview context before testing. No new environment variable is required.

## Verify before production

Run `node --test tests/royal-voting.test.mjs`. These tests emulate the Blob conditional-write contract and cover authentication, QR link construction, duplicate ballots, parallel voting, voting closure, result reveal, independent categories, stale rounds, ties and zero votes.

In a Netlify deploy preview, open the voting page directly on a laptop: `https://PREVIEW-URL/royal-host.html?category=queen&key=YOUR_HOST_KEY`. Scan the QR from two different phones. Test both categories; reload a phone to confirm vote persistence, close voting and reveal the winner. Test the new host navigation and a short quiz in a separate test site or local Netlify development environment with isolated quiz data. **Do not open the preview's existing quiz host, join a preview quiz, or reset its quiz:** the pre-existing quiz Blob store is site-scoped, so those actions can affect the live quiz. Merge into the production branch only after testing and approval.
