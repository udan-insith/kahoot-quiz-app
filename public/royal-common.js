window.Royal = (() => {
  const params = new URLSearchParams(location.search);
  const category = params.get('category');
  const titles = { queen: 'Queen WPS 2026', king: 'King WPS 2026' };
  const valid = Object.hasOwn(titles, category);
  const title = valid ? titles[category] : 'WPS 2026';
  const el = id => document.getElementById(id);
  const visible = (id, show) => el(id).classList.toggle('hidden', !show);
  function node(tag, cls, value) {
    const element = document.createElement(tag);
    if (cls) element.className = cls;
    if (value !== undefined) element.textContent = value;
    return element;
  }
  async function api(action, { hostKey, voterId, round, data } = {}) {
    const url = new URL('/.netlify/functions/royal', location.origin);
    url.searchParams.set('category', category);
    url.searchParams.set('action', action);
    if (round) url.searchParams.set('round', round);
    const headers = {};
    if (hostKey !== undefined) headers.Authorization = 'Bearer ' + hostKey;
    if (voterId) headers['X-Voter-Id'] = voterId;
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    const response = await fetch(url, {
      method: data === undefined ? 'GET' : 'POST',
      headers, cache: 'no-store', ...(data !== undefined && { body: JSON.stringify(data) })
    });
    let out;
    try { out = await response.json(); } catch { throw new Error('Voting service is unavailable. Try again shortly.'); }
    if (!response.ok) throw new Error(out.error || 'Unable to connect to voting.');
    return out;
  }
  function error(message = '') {
    el('error').textContent = message;
    visible('error', Boolean(message));
  }
  let confettiTimer;
  function celebrate() {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const layer = el('confetti');
    const colors = ['#ffce68', '#fff0ca', '#c290ff', '#ef7b9f', '#ffffff'];
    clearTimeout(confettiTimer);
    layer.replaceChildren(...Array.from({ length: 95 }, (_, i) => {
      const element = node('i');
      element.style.cssText = 'left:' + Math.random() * 100 + '%;background:' + colors[i % colors.length] +
        ';--duration:' + (3 + Math.random() * 3) + 's;--delay:' + Math.random() * 1.7 + 's;--drift:' + (Math.random() * 280 - 140) + 'px';
      return element;
    }));
    confettiTimer = setTimeout(() => layer.replaceChildren(), 8000);
  }
  function result(state) {
    const winners = state.winners || [];
    el('result-title').textContent = !winners.length ? 'No winner' : winners.length > 1 ? 'It’s a tie!' : 'Congratulations!';
    el('result-names').textContent = winners.map(c => c.name).join(' & ');
    el('result-detail').textContent = !winners.length ? 'No votes were cast.' :
      (winners.length > 1 ? 'Each received ' : 'Won with ') + winners[0].votes + ' of ' + state.total + ' votes';
    return winners.length;
  }
  return { params, category, valid, title, el, visible, node, api, error, celebrate, result };
})();
