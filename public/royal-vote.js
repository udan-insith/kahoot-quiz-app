(() => {
  const R = Royal, { el, visible, node } = R;
  const round = R.params.get('round');
  el('title').textContent = R.title;
  document.title = R.title + ' • Cast your vote';
  if (!R.valid || !round) {
    el('status').textContent = 'Scan the QR code on the host screen to access the ballot.';
    return;
  }
  let voterId;
  try {
    // Keep the same anonymous identity across reloads and both categories.
    const storageKey = 'wps-royal-voter-2026';
    voterId = localStorage.getItem(storageKey);
    if (!voterId || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(voterId)) {
      voterId = crypto.randomUUID();
      localStorage.setItem(storageKey, voterId);
    }
  } catch {
    el('status').textContent = 'Please open the ballot in a browser that allows local storage.';
    return;
  }
  let state, selected = '', busy = false, serial = 0, timer, signature, celebrated = false;
  const call = (action, options = {}) => R.api(action, { voterId, round, ...options });
  const schedule = (delay = 2500) => { clearTimeout(timer); timer = setTimeout(poll, delay); };

  function render() {
    if (!state) return;
    const { phase, myVote, candidates = [] } = state;
    const voting = phase === 'open' && !myVote;
    visible('ballot', voting);
    visible('receipt', Boolean(myVote));
    visible('result', phase === 'revealed');
    if (myVote) {
      el('chosen').textContent = 'You voted for ' + (candidates.find(c => c.id === myVote)?.name || 'your candidate') + '.';
    }
    const statuses = {
      draft: 'Waiting for the host to open voting. Keep this page open.',
      open: myVote ? 'Waiting for the voting to finish…' : 'Voting is open now.',
      closed: 'Voting is closed. Waiting for the winner announcement…',
      revealed: 'The results are in!',
      missing: 'This voting round has ended or changed. Scan the current QR code.'
    };
    el('status').textContent = statuses[phase] || 'Waiting for voting…';
    if (phase === 'revealed') {
      const count = R.result(state);
      if (!celebrated && count === 1) R.celebrate();
      celebrated = true;
    }
    if (!candidates.some(c => c.id === selected)) selected = '';
    if (voting) {
      const nextSignature = JSON.stringify(candidates);
      if (nextSignature !== signature) {
        signature = nextSignature;
        el('options').replaceChildren(...candidates.map(c => {
          const button = node('button', 'vote-option', c.name);
          button.type = 'button'; button.dataset.id = c.id;
          button.onclick = () => { selected = c.id; syncSelection(); };
          return button;
        }));
      }
      syncSelection();
    }
  }

  function syncSelection() {
    for (const button of el('options').children) {
      button.setAttribute('aria-pressed', String(selected === button.dataset.id));
      button.disabled = busy;
    }
    el('submit').disabled = !selected || busy;
    el('submit').textContent = busy ? 'Submitting…' : 'Cast my vote';
  }

  async function poll() {
    if (busy) return schedule();
    const version = ++serial;
    try {
      const next = await call('state');
      if (version !== serial) return;
      state = next; R.error(); render();
    } catch (err) {
      if (version !== serial) return;
      R.error(err.message);
    } finally {
      if (version === serial && !['missing','revealed'].includes(state?.phase)) schedule();
    }
  }

  el('submit').onclick = async () => {
    if (busy || !selected || state?.phase !== 'open' || state.myVote) return;
    busy = true; ++serial; clearTimeout(timer); syncSelection(); R.error();
    try {
      state = await call('vote', { data: { round, candidate: selected } });
      render();
    } catch (err) {
      R.error(err.message + ' If it was submitted, your receipt will appear automatically.');
    } finally { busy = false; syncSelection(); schedule(1000); }
  };
  poll();
})();
