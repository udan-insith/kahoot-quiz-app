import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createRoyalHandler } from '../netlify/royal-voting.mjs';

// Simulates the conditional-write contract of Netlify Blobs with overlapping reads.
class MemoryStore {
  entries = new Map();
  version = 0;
  async get(key) { return structuredClone(this.entries.get(key)?.data ?? null); }
  async getWithMetadata(key) { return structuredClone(this.entries.get(key) ?? null); }
  async setJSON(key, data, opts) {
    const current = this.entries.get(key);
    if (opts.onlyIfNew && current || opts.onlyIfMatch && current?.etag !== opts.onlyIfMatch) return { modified: false };
    const etag = String(++this.version);
    this.entries.set(key, { data: structuredClone(data), etag });
    return { modified: true, etag };
  }
}

function fixture() {
  const db = new MemoryStore();
  const handler = createRoyalHandler({
    getStore: () => db,
    getHostKey: () => 'test-secret',
    qrCode: async link => 'test-qr:' + link
  });
  async function call(action, { category = 'queen', host = true, data, voter = randomUUID(), round } = {}) {
    const url = new URL('https://example.netlify.app/.netlify/functions/royal');
    url.searchParams.set('category', category);
    url.searchParams.set('action', action);
    if (round) url.searchParams.set('round', round);
    const headers = host ? { Authorization: 'Bearer test-secret' } : { 'X-Voter-Id': voter };
    const response = await handler(new Request(url, {
      method: data === undefined ? 'GET' : 'POST', headers,
      ...(data !== undefined && { body: JSON.stringify(data) })
    }));
    return { status: response.status, ...(await response.json()) };
  }
  async function open(category = 'queen') {
    const { round } = await call('ensure', { category, data: {} });
    for (const name of ['Alex', 'Sam']) assert.equal((await call('add', { category, data: { round, name } })).status, 200);
    return call('open', { category, data: { round } });
  }
  return { call, open, db };
}

test('host authentication, validation, and public QR without host key', async () => {
  const { call } = fixture();
  assert.equal((await call('ensure', { host: false, data: {} })).status, 403);
  assert.equal((await call('host', { category: 'constructor' })).status, 400);
  assert.equal((await call('ensure')).status, 405);
  const { round } = await call('ensure', { data: {} });
  assert.equal((await call('ensure', { data: {} })).round, round);
  assert.equal((await call('open', { data: { round } })).status, 400);
  assert.equal((await call('add', { data: { round, name: '  ' } })).status, 400);
  assert.equal((await call('add', { data: { round, name: 'Alex' } })).status, 200);
  assert.equal((await call('add', { data: { round, name: ' alex ' } })).status, 409);
  const qr = await call('qr', { round });
  const link = new URL(qr.link);
  assert.equal(link.pathname, '/royal-vote.html');
  assert.equal(link.searchParams.get('round'), round);
  assert.equal(link.searchParams.get('category'), 'queen');
  assert.equal(link.searchParams.has('key'), false);
  assert.equal(qr.qr, 'test-qr:' + qr.link);
});

test('one ballot per browser, category isolation, locked candidates and private tallies', async () => {
  const { call, open } = fixture();
  const queen = await open(), king = await open('king'), voter = randomUUID();
  const [a, b] = queen.candidates;
  const vote = (candidate, extra = {}) => call('vote', { host: false, voter, data: { round: queen.round, candidate }, ...extra });
  assert.equal((await vote(a.id)).myVote, a.id);
  assert.equal((await vote(a.id)).status, 200);
  assert.equal((await vote(b.id)).status, 409);
  assert.equal((await vote('invalid', { voter: randomUUID() })).status, 400);
  assert.equal((await call('vote', { host: false, category: 'king', voter, data: { round: king.round, candidate: king.candidates[0].id } })).status, 200);
  const publicState = await call('state', { host: false, voter, round: queen.round });
  assert.equal(publicState.myVote, a.id);
  assert.equal(publicState.total, undefined);
  assert.equal(publicState.candidates[0].votes, undefined);
  assert.equal(publicState.ballots, undefined);
  assert.equal((await call('host')).total, 1);
  assert.equal((await call('host', { category: 'king' })).total, 1);
  assert.equal((await call('add', { data: { round: queen.round, name: 'Late name' } })).status, 409);
  assert.equal((await call('remove', { data: { round: queen.round, candidate: a.id } })).status, 409);
  assert.equal((await call('new', { data: { round: queen.round } })).status, 409);
});

test('simultaneous votes are counted exactly once and closing cannot race a late ballot', async () => {
  const { call, open } = fixture();
  const { round, candidates } = await open();
  const vote = (voter = randomUUID(), candidate = candidates[0].id) => call('vote', { host: false, voter, data: { round, candidate } });
  const shared = randomUUID();
  const all = await Promise.all([...Array.from({ length: 50 }, () => vote()), vote(shared), vote(shared)]);
  assert(all.every(v => v.status === 200));
  assert.equal((await call('host')).total, 51);
  const racing = [...Array.from({ length: 10 }, () => vote()), call('close', { data: { round } })];
  const decisions = await Promise.all(racing);
  assert.equal(decisions.at(-1).status, 200);
  const expected = 51 + decisions.slice(0,-1).filter(v => v.status === 200).length;
  assert.equal((await call('host')).total, expected);
  assert.equal((await vote()).status, 409);
  assert.equal((await call('state', { host: false, round })).total, undefined);
  const revealed = await call('reveal', { data: { round } });
  assert.equal(revealed.total, expected);
  assert.equal(revealed.winners[0].id, candidates[0].id);
  assert.equal((await call('state', { host: false, round })).winners[0].id, candidates[0].id);
});

test('ties and no-vote rounds are explicit; new QR invalidates previous round only', async () => {
  const { call, open } = fixture();
  const queen = await open(), king = await open('king');
  for (const candidate of queen.candidates) await call('vote', { host: false, data: { round: queen.round, candidate: candidate.id } });
  assert.equal((await call('reveal', { data: { round: queen.round } })).status, 409);
  await call('close', { data: { round: queen.round } });
  assert.equal((await call('reveal', { data: { round: queen.round } })).winners.length, 2);
  const fresh = await call('new', { data: { round: queen.round } });
  assert.notEqual(fresh.round, queen.round);
  assert.equal(fresh.total, 0);
  assert.equal((await call('state', { host: false, round: queen.round })).phase, 'missing');
  assert.equal((await call('vote', { host: false, data: { round: queen.round, candidate: queen.candidates[0].id } })).status, 409);
  assert.equal((await call('host', { category: 'king' })).round, king.round);
  await call('close', { category: 'king', data: { round: king.round } });
  assert.deepEqual((await call('reveal', { category: 'king', data: { round: king.round } })).winners, []);
});
