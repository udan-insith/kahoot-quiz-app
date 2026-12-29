(() => {
  const R = Royal, { el, visible, node } = R;
  const key = R.params.get('key') || '';
  const hostURL = (category) => {
    const url = new URL('/royal-host.html', location.origin);
    url.searchParams.set('category', category);
    url.searchParams.set('key', key);
    return url.href;
  };
  const back = new URL('/host', location.origin);
  back.searchParams.set('key', key);
  el('back').href = back.href;
  for (const category of ['queen', 'king']) {
    el(category).href = hostURL(category);
    if (category === R.category) el(category).setAttribute('aria-current', 'page');
  }
  el('title').textContent = R.title;
  document.title = R.title + ' • Voting host';
  el('fullscreen').onclick = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch { R.error('Full screen is not available in this browser.'); }
  };
  if (!R.valid || !key) {
    el('loading').textContent = !key ? 'Open this page from your authorized quiz host screen.' : 'Select King or Queen to begin.';
    return;
  }

  let state, busy = false, timer, serial = 0, qrRound, qrBusy = false, listSignature, celebrated;
  const call = (action, options = {}) => R.api(action, { hostKey: key, ...options });
  const schedule = (ms = 2500) => { clearTimeout(timer); timer = setTimeout(poll, ms); };
  const phaseLabels = { draft: 'Waiting for host', open: 'Voting open', closed: 'Voting closed', revealed: 'Results revealed' };

  async function updateQR(round) {
    if (qrRound === round || qrBusy) return;
    qrBusy = true;
    visible('qr', false); visible('qr-loading', true); visible('vote-link', false);
    el('copy').disabled = true; el('qr-error').textContent = '';
    try {
      const { link, qr } = await call('qr', { round });
      if (state?.round !== round) return;
      el('qr').src = qr;
      el('vote-link').href = link; el('vote-link').textContent = link;
      visible('qr', true); visible('qr-loading', false); visible('vote-link', true);
      el('copy').disabled = false; qrRound = round;
    } catch (err) {
      if (state?.round === round) el('qr-error').textContent = err.message + ' Retrying…';
    } finally {
      qrBusy = false;
      if (state && state.round !== round) updateQR(state.round);
    }
  }

  el('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(el('vote-link').href);
      el('qr-error').textContent = 'Voting link copied.';
    } catch { el('qr-error').textContent = 'Copy the visible voting link manually.'; }
  };

  function render() {
    if (!state || state.phase === 'missing') return;
    visible('loading', false); visible('session', true);
    const { phase, candidates, total, round } = state;
    const draft = phase === 'draft', revealed = phase === 'revealed';
    el('session').classList.toggle('revealed', revealed);
    el('phase').textContent = phaseLabels[phase]; el('phase').dataset.phase = phase;
    el('total').textContent = total;
    visible('setup', draft); visible('empty', !candidates.length);
    visible('open', draft); visible('close', phase === 'open'); visible('reveal', phase === 'closed');
    visible('reset', phase !== 'open' && (candidates.length > 0 || revealed));
    visible('result', revealed);
    el('list-title').textContent = draft ? 'Ballot list' : 'Vote totals';
    const hints = {
      draft: candidates.length < 2 ? 'Add at least two candidates to open voting.' : 'Open voting when everyone is ready. Names will be locked.',
      open: 'Keep this screen open. The totals update as phones vote.',
      closed: 'The votes are locked. Reveal the result when you are ready.',
      revealed: 'A new round clears only this category’s ballot.'
    };
    el('hint').textContent = hints[phase];
    for (const id of ['add','close','reveal','reset']) el(id).disabled = busy;
    el('open').disabled = busy || candidates.length < 2;
    if (revealed) {
      const winnerCount = R.result(state);
      visible('celebrate', winnerCount === 1);
      if (winnerCount === 1 && celebrated !== round) { celebrated = round; R.celebrate(); }
    }

    const signature = JSON.stringify([phase, candidates, total, busy]);
    if (signature !== listSignature) {
      listSignature = signature;
      const rows = candidates.map(c => {
        const row = node('div', 'candidate-row');
        row.append(node('span', 'candidate-name', c.name));
        if (draft) {
          const remove = node('button', 'remove', 'Remove');
          remove.type = 'button'; remove.disabled = busy;
          remove.setAttribute('aria-label', 'Remove ' + c.name);
          remove.onclick = () => mutate('remove', { candidate: c.id });
          row.append(remove);
        } else {
          row.append(node('span', 'candidate-count', c.votes + (c.votes === 1 ? ' vote' : ' votes')));
          const bar = node('span', 'candidate-bar'); bar.setAttribute('aria-hidden','true');
          const fill = node('i'); fill.style.width = (total ? c.votes / total * 100 : 0) + '%';
          bar.append(fill); row.append(bar);
        }
        return row;
      });
      el('candidates').replaceChildren(...rows);
    }
    if (!revealed) updateQR(round);
  }

  async function poll() {
    if (busy) return schedule();
    const version = ++serial;
    try {
      let next = await call('host');
      if (version !== serial) return;
      if (next.phase === 'missing') next = await call('ensure', { data: {} });
      if (version !== serial) return;
      state = next; R.error(); render();
    } catch (err) {
      if (version !== serial) return;
      R.error(err.message); visible('loading', false);
    } finally {
      if (version === serial) schedule();
    }
  }

  async function mutate(action, data = {}) {
    if (busy || !state) return false;
    busy = true; ++serial; clearTimeout(timer); R.error(); render();
    try {
      const next = await call(action, { data: { ...data, round: state.round } });
      state = next;
      return true;
    } catch (err) {
      R.error(err.message); return false;
    } finally { busy = false; render(); schedule(); }
  }

  el('candidate-form').onsubmit = async event => {
    event.preventDefault();
    const input = el('candidate');
    if (await mutate('add', { name: input.value })) { input.value = ''; input.focus(); }
  };
  el('open').onclick = () => mutate('open');
  el('close').onclick = () => {
    if (confirm('Close voting? No more votes will be accepted.')) mutate('close');
  };
  el('reveal').onclick = () => mutate('reveal');
  el('reset').onclick = () => {
    if (confirm('Start a fresh ' + R.title + ' round? This clears the current ballot and voting link.')) mutate('new');
  };
  el('celebrate').onclick = R.celebrate;
  poll();
})();
