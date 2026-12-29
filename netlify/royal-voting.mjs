// The royal vote is intentionally independent of all quiz data.
import { createHash, randomUUID } from 'node:crypto';

const CATEGORIES = { queen: 'Queen WPS 2026', king: 'King WPS 2026' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HOST_READ = new Set(['host', 'qr']);
const HOST_WRITE = new Set(['ensure', 'new', 'add', 'remove', 'open', 'close', 'reveal']);
const failure = (message, status = 400) => Object.assign(new Error(message), { status });
const json = (body, status = 200) => Response.json(body, {
  status, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }
});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const newRound = () => ({ id: randomUUID(), phase: 'draft', candidates: [], ballots: {} });
const voterKey = id => createHash('sha256').update(id.toLowerCase()).digest('hex');

function results(round) {
  const counts = new Map(round.candidates.map(c => [c.id, 0]));
  for (const id of Object.values(round.ballots)) {
    if (counts.has(id)) counts.set(id, counts.get(id) + 1);
  }
  const candidates = round.candidates.map(c => ({ ...c, votes: counts.get(c.id) }));
  const total = candidates.reduce((sum, c) => sum + c.votes, 0);
  const high = Math.max(0, ...candidates.map(c => c.votes));
  return { candidates, total, winners: high ? candidates.filter(c => c.votes === high) : [] };
}

function view(category, round, { host = false, voter = null } = {}) {
  const title = CATEGORIES[category];
  if (!round) return { category, title, phase: 'missing' };
  const show = round.phase === 'revealed';
  const tally = host || show ? results(round) : null;
  return {
    category, title, round: round.id, phase: round.phase,
    candidates: tally ? tally.candidates : round.candidates,
    ...(tally && { total: tally.total, winners: tally.winners }),
    ...(!host && { myVote: voter ? round.ballots[voter] || null : null })
  };
}

// A conditional write on the whole round serializes votes and host changes.
// The same revision cannot accept a ballot AND close voting concurrently.
async function change(store, key, update) {
  for (let attempt = 0; attempt < 20; attempt++) {
    const entry = await store.getWithMetadata(key, { type: 'json', consistency: 'strong' });
    const before = entry?.data ?? null;
    const after = update(before);
    if (after === before) return before;
    if (entry && !entry.etag) throw failure('Unable to verify the voting data version.', 503);
    const condition = entry ? { onlyIfMatch: entry.etag } : { onlyIfNew: true };
    const { modified } = await store.setJSON(key, after, condition);
    if (modified) return after;
    await sleep(Math.random() * Math.min(350, 20 * 2 ** attempt));
  }
  throw failure('Voting is busy. Please try again.', 503);
}

function current(round, id) {
  if (!round || round.id !== id) throw failure('This voting round is no longer active. Scan the current QR code.', 409);
  return round;
}

function hostUpdate(action, existing, data) {
  if (action === 'ensure') return existing || newRound();
  const round = current(existing, data.round);
  if (action === 'new') {
    if (round.phase === 'open') throw failure('Close voting before starting a new round.', 409);
    return newRound();
  }
  if (action === 'add' || action === 'remove') {
    if (round.phase !== 'draft') throw failure('Candidate names are locked after voting opens.', 409);
    if (action === 'remove') return { ...round, candidates: round.candidates.filter(c => c.id !== data.candidate) };
    const name = typeof data.name === 'string' ? data.name.trim().replace(/\s+/g, ' ').normalize('NFC') : '';
    if (!name || [...name].length > 80) throw failure('Enter a candidate name (1–80 characters).');
    if (round.candidates.length >= 40) throw failure('A round can have up to 40 candidates.');
    if (round.candidates.some(c => c.name.toLowerCase() === name.toLowerCase())) throw failure('That name is already on the list.', 409);
    return { ...round, candidates: [...round.candidates, { id: randomUUID(), name }] };
  }
  const transitions = { open: ['draft', 'open'], close: ['open', 'closed'], reveal: ['closed', 'revealed'] };
  const [from, to] = transitions[action];
  if (round.phase === to) return round; // safe retry after an interrupted response
  if (round.phase !== from) throw failure('That action is not available in this voting round.', 409);
  if (action === 'open' && round.candidates.length < 2) throw failure('Add at least two candidates before opening voting.');
  return { ...round, phase: to };
}

export function createRoyalHandler({ getStore, qrCode, getHostKey }) {
  return async req => {
    try {
      const url = new URL(req.url);
      const category = url.searchParams.get('category');
      const action = url.searchParams.get('action');
      if (!Object.hasOwn(CATEGORIES, category)) throw failure('Choose King or Queen.');
      const isHost = HOST_READ.has(action) || HOST_WRITE.has(action);
      if (!isHost && action !== 'state' && action !== 'vote') throw failure('Not found.', 404);
      const post = HOST_WRITE.has(action) || action === 'vote';
      if (req.method !== (post ? 'POST' : 'GET')) throw failure('Method not allowed.', 405);
      if (isHost) {
        const secret = getHostKey();
        if (!secret) throw failure('HOST_KEY is not configured on this deployment.', 503);
        if (req.headers.get('Authorization') !== 'Bearer ' + secret) throw failure('Wrong host key.', 403);
      }
      let data = {};
      if (post) {
        try { data = await req.json(); } catch { throw failure('Invalid request.'); }
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw failure('Invalid request.');
      }
      const db = getStore();
      const key = 'round/' + category;
      const read = () => db.get(key, { type: 'json', consistency: 'strong' });
      if (action === 'host') return json(view(category, await read(), { host: true }));
      if (action === 'qr') {
        const round = current(await read(), url.searchParams.get('round'));
        const link = new URL('/royal-vote.html', url.origin);
        link.searchParams.set('category', category);
        link.searchParams.set('round', round.id);
        return json({ link: link.href, qr: await qrCode(link.href) });
      }
      if (HOST_WRITE.has(action)) {
        const round = await change(db, key, r => hostUpdate(action, r, data));
        return json(view(category, round, { host: true }));
      }
      const voterId = req.headers.get('X-Voter-Id') || '';
      const voter = UUID.test(voterId) ? voterKey(voterId) : null;
      if (!voter) throw failure('Voting needs a valid browser ID. Reload the ballot.');
      if (action === 'state') {
        const id = url.searchParams.get('round');
        const round = await read();
        if (!round || round.id !== id) return json(view(category, null));
        return json(view(category, round, { voter }));
      }
      const round = await change(db, key, existing => {
        const r = current(existing, data.round);
        const previous = r.ballots[voter];
        if (previous) {
          if (previous === data.candidate) return r; // idempotent retry
          throw failure('You have already voted in this round.', 409);
        }
        if (r.phase !== 'open') throw failure('Voting is not open.', 409);
        if (!r.candidates.some(c => c.id === data.candidate)) throw failure('Choose a candidate from the list.');
        return { ...r, ballots: { ...r.ballots, [voter]: data.candidate } };
      });
      return json(view(category, round, { voter }));
    } catch (error) {
      if (!error.status) console.error('Royal voting:', error);
      return json({ error: error.status ? error.message : 'Unable to connect to voting. Please try again.' }, error.status || 500);
    }
  };
}
