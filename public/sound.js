/* All sounds are generated in the browser. Put your own public/laugh.mp3 to replace the laugh. */
const Sound = (() => {
  let ctx, music, muted = false;
  function unlock() {
    ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
  }
  function tone(freq, at = 0, len = .15, type = 'triangle', vol = .2, endFreq) {
    if (!ctx || muted) return;
    const t = ctx.currentTime + at, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + len);
    g.gain.setValueAtTime(.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + .02);
    g.gain.exponentialRampToValueAtTime(.0001, t + len);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + len + .05);
  }
  // one "ha": a buzzy voice passed through two vowel filters
  function ha(at, pitch, vol) {
    const t = ctx.currentTime + at, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(pitch * 1.15, t);
    o.frequency.exponentialRampToValueAtTime(pitch * .85, t + .13);
    g.gain.setValueAtTime(.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + .03);
    g.gain.exponentialRampToValueAtTime(.0001, t + .15);
    [800, 1200].forEach(f => {
      const b = ctx.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = f; b.Q.value = 6;
      o.connect(b).connect(g);
    });
    g.connect(ctx.destination); o.start(t); o.stop(t + .2);
  }
  function synthLaugh() {
    [[220, 0], [300, .12], [140, .3], [260, .5]].forEach(([pitch, delay]) => {
      for (let i = 0; i < 12; i++) ha(delay + i * .19, pitch * (1 - i * .018), .5);
    });
  }
  /* Background tune: 4 bars of 16 steps, 120 beats a minute */
  const BASS = [110, 87.31, 130.81, 98];                          // A  F  C  G
  const CHORDS = [[440, 523, 659], [349, 440, 523], [392, 523, 659], [392, 494, 587]];
  const LEAD = [
    [880, 0, 0, 1047, 0, 0, 1319, 0, 1175, 0, 1047, 0, 880, 0, 0, 0],
    [698, 0, 0, 880, 0, 0, 1047, 0, 880, 0, 0, 0, 1047, 0, 880, 0],
    [784, 0, 0, 1047, 0, 0, 1319, 0, 1568, 0, 1319, 0, 1047, 0, 0, 0],
    [988, 0, 1175, 0, 988, 0, 784, 0, 880, 0, 988, 0, 1175, 0, 0, 0]
  ];
  let noise;
  function hiss(len, freq, vol) {
    if (!noise) {
      noise = ctx.createBuffer(1, ctx.sampleRate * .3, ctx.sampleRate);
      noise.getChannelData(0).forEach((_, i, d) => d[i] = Math.random() * 2 - 1);
    }
    const t = ctx.currentTime, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = noise; f.type = 'highpass'; f.frequency.value = freq;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(.0001, t + len);
    src.connect(f).connect(g).connect(ctx.destination); src.start(t); src.stop(t + len);
  }
  function playStep(step) {
    const i = step % 16, bar = Math.floor(step / 16) % 4;
    if (i % 4 === 0) tone(150, 0, .16, 'sine', .5, 45);            // kick
    if (i % 8 === 4) hiss(.16, 1500, .25);                         // snare
    if (i % 4 === 2) hiss(.05, 7000, .2);                          // hi-hat
    if (i % 2 === 0) tone(BASS[bar] * (i % 4 === 2 ? 2 : 1), 0, .2, 'triangle', .28);
    if (i === 3 || i === 6 || i === 11) CHORDS[bar].forEach(f => tone(f, 0, .14, 'sawtooth', .035));
    if (LEAD[bar][i]) tone(LEAD[bar][i], 0, .22, 'square', .07);
  }
  return {
    unlock,
    toggle() { muted = !muted; if (muted) this.stopMusic(); return muted; },
    join() { tone(500, 0, .12, 'sine', .25, 900); },
    tick() { tone(1000, 0, .05, 'square', .06); },
    go() { [523, 659, 784].forEach((f, i) => tone(f, i * .08, .2)); },
    correct() { [660, 880, 1320].forEach((f, i) => tone(f, i * .09, .22)); },
    wrong() { tone(220, 0, .45, 'sawtooth', .18, 80); },
    fanfare() { [523, 523, 523, 698, 880, 784, 880, 1047].forEach((f, i) => tone(f, i * .17, i === 7 ? .9 : .18, 'square', .12)); },
    laugh() {
      unlock();
      if (muted) return;
      const custom = new Audio('/laugh.mp3');
      custom.play().catch(synthLaugh);
    },
    startMusic() {
      if (music || muted || !ctx) return;
      // your own track (public/music.mp3) is used if it exists, otherwise the built-in tune
      const player = music = { audio: new Audio('/music.mp3'), timer: null };
      player.audio.loop = true;
      player.audio.play().catch(() => {
        if (music !== player) return;
        let step = 0;
        player.timer = setInterval(() => playStep(step++), 125);
      });
    },
    stopMusic() {
      if (!music) return;
      clearInterval(music.timer); music.audio.pause(); music = null;
    }
  };
})();

/* Paper confetti thrown from both lower corners */
let fxFrame;
function celebrate(ms = 6000) {
  const c = document.getElementById('fx'), x = c.getContext('2d');
  cancelAnimationFrame(fxFrame);
  const dpr = devicePixelRatio || 1, w = innerWidth, h = innerHeight;
  c.width = w * dpr; c.height = h * dpr; x.scale(dpr, dpr);
  if (!ms || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors = ['#f5b301', '#d9483b', '#3b82d6', '#2f9e63', '#ffffff'];
  const power = Math.sqrt(h) * .72;
  const bits = Array.from({ length: Math.min(260, w / 4 + 80) }, (_, i) => {
    const side = i % 2 ? 1 : -1, speed = power * (.45 + Math.random() * .65), angle = .25 + Math.random() * .55;
    return { x: side > 0 ? 0 : w, y: h, vx: side * Math.sin(angle) * speed, vy: -Math.cos(angle) * speed,
      spin: Math.random() * 6, turn: .08 + Math.random() * .16, s: 7 + Math.random() * 7, color: colors[i % 5] };
  });
  const start = performance.now();
  let last = start;
  (function frame(now) {
    const dt = Math.min(3, Math.max(0, now - last) / 16.7); last = now;
    x.clearRect(0, 0, w, h);
    if (now - start > ms) return;
    x.globalAlpha = Math.min(1, (ms - (now - start)) / 900);
    bits.forEach(b => {
      b.vx *= Math.pow(.985, dt); b.vy = Math.min(b.vy * Math.pow(.985, dt) + .3 * dt, 3.2);
      b.x += (b.vx + Math.sin(b.spin) * .8) * dt; b.y += b.vy * dt; b.spin += b.turn * dt;
      x.save(); x.translate(b.x, b.y); x.rotate(b.spin * .5);
      x.fillStyle = b.color; x.fillRect(-b.s / 2, -b.s * Math.cos(b.spin) / 3, b.s, b.s * Math.cos(b.spin) / 1.5);
      x.restore();
    });
    fxFrame = requestAnimationFrame(frame);
  })(start);
}
