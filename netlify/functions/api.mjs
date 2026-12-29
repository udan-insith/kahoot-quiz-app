import { getStore } from '@netlify/blobs';
import QRCode from 'qrcode';
import QUESTIONS from '../questions.mjs';

const COUNTDOWN = 5000;  // long enough for every phone to notice the start
const GRACE = 2000;      // network delay allowance
const IDLE = 45000;      // a silent player stops holding up the end of the game

/*
  Storage layout. Each player record is written only by that player, so
  many phones answering at once cannot overwrite each other.
    game       phase, seconds, startAt, round   (host writes)
    board      ranks for the phones              (host writes)
    images     question number -> version        (host writes)
    p/<token>  one player
    n/<name>   reserves a name
    img/<n>    background picture
*/
// Netlify Blobs credentials can rotate between function invocations.
// Resolve the current request's store instead of caching a client with an expired token.
const db = () => getStore({ name: 'office-quiz', consistency: 'strong' });
const read = async (key, fallback) => (await db().get(key, { type: 'json' })) ?? fallback;
const write = (key, value) => db().setJSON(key, value);
const NEW_GAME = { phase: 'lobby', seconds: 20, startAt: 0, round: 0, mode: 'host', q: 0, qStart: 0, revealed: false };
const NEXT_DELAY = 3000; // 3-2-1 before each following question

const json = (data, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const nameKey = name => 'n/' + encodeURIComponent(name.toLowerCase());

/* ---------- game logic ---------- */
function submit(p, game, choice) {
  const q = QUESTIONS[p.index];
  const limit = game.seconds * 1000;
  const taken = Math.max(0, Date.now() - p.startedAt);
  const inTime = taken <= limit + GRACE;
  const correct = inTime && choice === q.answer - 1;
  let points = 0;
  if (correct) {
    points = 500 + Math.round(500 * Math.max(0, 1 - taken / limit));
    p.streak++; p.correct++; p.score += points;
  } else p.streak = 0;
  p.time += Math.min(taken, limit);
  p.answer = { choice: inTime ? choice : -1, correct, points, right: q.answer - 1 };
  p.history[p.index] = { choice: p.answer.choice, correct };
}

// Host mode: move the player to the question on the big screen. Missed questions count as wrong.
function follow(p, game) {
  for (let i = p.index; i < game.q; i++) if (!p.history[i]) {
    p.history[i] = { choice: -1, correct: false };
    p.streak = 0; p.time += game.seconds * 1000;
  }
  if (p.index !== game.q) { p.index = game.q; p.answer = null; }
  p.startedAt = game.qStart;
}

// Brings a stored player up to date with the current round and clock
function current(p, game) {
  if (p.round !== game.round) Object.assign(p, {
    round: game.round, score: 0, correct: 0, streak: 0, time: 0, index: 0, history: [], answer: null, finished: false,
    startedAt: Math.max(game.startAt, p.joined + 1000)
  });
  if (game.mode === 'host' && game.phase === 'playing') follow(p, game);
  const over = Date.now() > p.startedAt + game.seconds * 1000 + GRACE || (game.mode === 'host' && game.revealed);
  if (game.phase === 'playing' && !p.finished && !p.answer && over) submit(p, game, -1);
  return p;
}

const idle = (p, game) => Date.now() > p.startedAt + game.seconds * 1000 + IDLE;

async function allPlayers(game) {
  const { blobs } = await db().list({ prefix: 'p/' });
  const list = await Promise.all(blobs.map(b => read(b.key, null)));
  return list.filter(Boolean).map(p => current(p, game));
}

function ranking(list, game) {
  return list
    .sort((a, b) => b.score - a.score || a.time - b.time || a.joined - b.joined)
    .map((p, i) => ({
      id: p.id, name: p.name, color: p.color, score: p.score, correct: p.correct,
      done: p.index + (p.answer ? 1 : 0), finished: p.finished,
      online: game.phase !== 'playing' || p.finished || !idle(p, game), rank: i + 1
    }));
}

function hardest(list) {
  let worst = null;
  QUESTIONS.forEach((q, i) => {
    const tried = list.map(p => p.history[i]).filter(Boolean);
    const wrong = tried.filter(h => !h.correct).length;
    if (wrong && (!worst || wrong / tried.length > worst.wrong / worst.tried))
      worst = { number: i + 1, question: q.question, answer: q.options[q.answer - 1], wrong, tried: tried.length };
  });
  return worst;
}

const saveBoard = (game, players) =>
  write('board', { round: game.round, count: players.length, ranks: Object.fromEntries(players.map(p => [p.id, p.rank])) });

// Called by the big screen: builds the scoreboard and ends a finished game
async function hostState(game) {
  const list = await allPlayers(game);
  if (game.mode !== 'host' && game.phase === 'playing' && list.some(p => p.finished) && list.every(p => p.finished || idle(p, game))) {
    game.phase = 'ended';
    await write('game', game);
  }
  const players = ranking(list, game);
  await saveBoard(game, players);
  let stage = null;
  if (game.mode === 'host' && game.phase === 'playing') {
    const q = QUESTIONS[game.q], images = await read('images', {});
    const answered = list.filter(p => p.answer).length;
    const limit = game.seconds * 1000, elapsed = Date.now() - game.qStart;
    const closed = game.revealed || elapsed >= limit + GRACE || (elapsed >= 0 && list.length > 0 && answered === list.length);
    stage = {
      index: game.q, question: q.question, options: q.options,
      image: images[game.q] ? `/img/${game.q}?v=${images[game.q]}` : null,
      startsIn: Math.max(0, -elapsed), remaining: Math.max(0, Math.min(limit, limit - elapsed)),
      answered, closed, right: closed ? q.answer - 1 : null
    };
  }
  return {
    mode: game.mode, round: game.round, stage,
    phase: game.phase, seconds: game.seconds, total: QUESTIONS.length, players,
    startsIn: game.phase === 'playing' ? Math.max(0, game.startAt - Date.now()) : 0,
    hardest: game.phase === 'ended' ? hardest(list) : null
  };
}

async function playerState(p, game) {
  const board = await read('board', { ranks: {}, count: 1 });
  const s = {
    phase: game.phase, mode: game.mode, round: game.round, total: QUESTIONS.length, seconds: game.seconds,
    players: Math.max(1, board.count),
    me: {
      name: p.name, color: p.color, score: p.score, correct: p.correct, streak: p.streak, finished: p.finished,
      rank: (board.round === game.round && board.ranks[p.id]) || 0
    },
    marks: QUESTIONS.map((_, i) => p.history[i] ? p.history[i].correct : null)
  };
  if (game.phase === 'playing' && !p.finished) {
    const q = QUESTIONS[p.index];
    const images = await read('images', {});
    s.index = p.index;
    s.startsIn = Math.max(0, p.startedAt - Date.now());
    s.remaining = Math.max(0, Math.min(game.seconds * 1000, p.startedAt + game.seconds * 1000 - Date.now()));
    s.question = q.question;
    s.options = q.options;
    s.image = images[p.index] ? `/img/${p.index}?v=${images[p.index]}` : null;
    s.answer = p.answer;
  }
  if (game.phase === 'ended') s.review = QUESTIONS.map((q, i) => ({
    question: q.question, answer: q.options[q.answer - 1],
    yours: q.options[p.history[i]?.choice] ?? null, correct: !!p.history[i]?.correct
  }));
  return s;
}

/* ---------- routes ---------- */
export default async req => {
  const url = new URL(req.url);
  // works with both /api/... and Netlify's default /.netlify/functions/api/...
  const route = url.pathname.replace(/^\/\.netlify\/functions\/api/, '/api').replace(/^\/api\/img\//, '/img/');

  const img = route.match(/^\/img\/(\d+)$/);
  if (img) {
    const data = await db().get('img/' + img[1], { type: 'arrayBuffer' });
    if (!data) return new Response('Not found', { status: 404 });
    return new Response(data, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=31536000' } });
  }

  let data = {};
  if (req.method === 'POST') {
    try { data = await req.json(); } catch { return json({ error: 'Bad request' }, 400); }
  }

  /* phones */
  if (route === '/api/join') {
    const name = String(data.name || '').trim().slice(0, 20);
    if (!name) return json({ error: 'නම ඇතුළත් කරන්න' }, 400);
    const game = await read('game', NEW_GAME);
    if (game.phase === 'ended') return json({ error: 'තරගය අවසන්. ඊළඟ වටය එනතුරු රැඳී සිටින්න' }, 409);
    const token = crypto.randomUUID();
    const { modified } = await db().setJSON(nameKey(name), token, { onlyIfNew: true });
    if (!modified) return json({ error: 'මේ නම දැනටමත් භාවිතයේ ඇත' }, 409);
    await write('p/' + token, {
      id: token.slice(0, 8), name, color: Math.floor(Math.random() * 8),
      joined: game.phase === 'playing' ? Date.now() : 0, round: -1
    });
    return json({ token });
  }

  if (['/api/state', '/api/answer', '/api/next'].includes(route)) {
    const token = data.token || url.searchParams.get('token');
    const [game, stored] = await Promise.all([read('game', NEW_GAME), read('p/' + token, null)]);
    if (!stored) return json({ phase: 'kicked' });
    const p = current(stored, game);
    if (route !== '/api/state' && game.phase === 'playing' && !p.finished && data.index === p.index && Date.now() >= p.startedAt - 500) {
      if (route === '/api/answer' && !p.answer) submit(p, game, Number(data.choice));
      if (route === '/api/next' && p.answer) {
        if (p.index + 1 >= QUESTIONS.length) p.finished = true;
        else { p.index++; p.answer = null; p.startedAt = Date.now(); }
      }
      await write('p/' + token, p);
    }
    return json(await playerState(p, game));
  }

  /* big screen */
  const key = process.env.HOST_KEY;
  if (!key) return json({ error: 'Set the HOST_KEY environment variable in Netlify, then deploy again.' }, 500);
  if (url.searchParams.get('key') !== key) return json({ error: 'Wrong host key' }, 403);
  const game = await read('game', NEW_GAME);

  if (route === '/api/host') return json(await hostState(game));

  if (route === '/api/setup') {
    const link = url.origin + '/play';
    const images = await read('images', {});
    return json({
      link, qr: await QRCode.toDataURL(link, { width: 600, margin: 2 }),
      questions: QUESTIONS.map((q, i) => ({ question: q.question, image: images[i] ? `/img/${i}?v=${images[i]}` : null }))
    });
  }
  if (route === '/api/start') {
    const list = await allPlayers(game);
    if (!list.length) return json({ error: 'No players yet' }, 400);
    await write('game', {
      phase: 'playing', round: game.round + 1, startAt: Date.now() + COUNTDOWN,
      mode: data.mode === 'self' ? 'self' : 'host', q: 0, qStart: Date.now() + COUNTDOWN, revealed: false,
      seconds: Math.min(300, Math.max(5, Number(data.seconds) || 20))
    });
    return json({});
  }
  if (route === '/api/reveal') {
    if (game.phase === 'playing' && data.from === game.q) await write('game', { ...game, revealed: true });
    return json({});
  }
  if (route === '/api/advance') {
    // "from" stops a double click from skipping a question
    if (game.phase !== 'playing' || game.mode !== 'host' || data.from !== game.q) return json({});
    if (game.q + 1 < QUESTIONS.length)
      await write('game', { ...game, q: game.q + 1, qStart: Date.now() + NEXT_DELAY, revealed: false });
    else {
      await saveBoard(game, ranking(await allPlayers({ ...game, revealed: true }), game));
      await write('game', { ...game, revealed: true, phase: 'ended' });
    }
    return json({});
  }
  if (route === '/api/end') {
    if (game.phase === 'playing') {
      await saveBoard(game, ranking(await allPlayers(game), game));
      await write('game', { ...game, phase: 'ended' });
    }
    return json({});
  }
  if (route === '/api/reset') {
    await write('game', { ...game, phase: 'lobby' });
    return json({});
  }
  if (route === '/api/kick') {
    const { blobs } = await db().list({ prefix: 'p/' });
    for (const b of blobs) {
      const p = await read(b.key, null);
      if (p?.id === data.id) await Promise.all([db().delete(b.key), db().delete(nameKey(p.name))]);
    }
    return json({});
  }
  if (route === '/api/image') {
    const i = Number(data.index);
    if (!Number.isInteger(i) || i < 0 || i >= QUESTIONS.length) return json({ error: 'Bad question' }, 400);
    const images = await read('images', {});
    if (!data.image) { delete images[i]; await db().delete('img/' + i); }
    else {
      const m = String(data.image).match(/^data:image\/jpeg;base64,(.+)$/);
      if (!m) return json({ error: 'Bad image' }, 400);
      const bytes = Buffer.from(m[1], 'base64');
      await db().set('img/' + i, new Blob([bytes]));
      images[i] = Date.now();
    }
    await write('images', images);
    return json({ image: images[i] ? `/img/${i}?v=${images[i]}` : null });
  }
  return json({ error: 'Not found' }, 404);
};
