const suggestions = new WeakMap();
const activeThreads = new Map();
const sending = new WeakMap();

export function registerSuggestion(text, readDraft) {
  return button => {
    if (!button) return;
    suggestions.set(button, { text, readDraft });
    button.dataset.autocomplet3Suggestion = '';
    return () => {
      suggestions.delete(button);
      delete button.dataset.autocomplet3Suggestion;
    };
  };
}

// Called from T3's didDispatch branch. Validation can reject an enabled button's click.
export function recordDispatch(form) {
  sending.get(form)?.();
}

function visible(element) {
  return element?.isConnected && element.getClientRects().length > 0 &&
    !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
    getComputedStyle(element).visibility === 'visible';
}

function ordinarySend(form) {
  const selector = 'button[type="submit"][data-autocomplet3-send="true"]';
  const buttons = [...form.querySelectorAll(selector)].filter(button => button.form === form && visible(button));
  return buttons.length === 1 ? buttons[0] : null;
}

// React keys this slot by environment and thread, and calls its cleanup on unmount.
export function mountComposer(slot) {
  const form = slot?.closest('form');
  const scope = form?.dataset.autocomplet3Thread;
  if (!scope) return;

  const doc = slot.ownerDocument;
  const mode = doc.createElement('select');
  const count = doc.createElement('input');
  const toggle = doc.createElement('button');
  const status = doc.createElement('span');
  const observer = new MutationObserver(advance);
  let remaining = 0;
  let lastAttempt;
  let pending;

  function updateControls() {
    const running = remaining > 0;
    mode.disabled = running;
    count.disabled = running;
    count.hidden = mode.value === 'unlimited';
    toggle.disabled = !running && !count.hidden && !count.validity.valid;
    toggle.textContent = running ? 'Stop auto-send' : 'Start auto-send';
    toggle.setAttribute('aria-pressed', String(running));
    status.textContent = running && Number.isFinite(remaining) ? `${remaining} left` : '';
  }

  function cancelPending() {
    if (!pending) return;
    clearTimeout(pending.timeout);
    pending = undefined;
  }

  function stop() {
    observer.disconnect();
    if (activeThreads.get(scope) === stop) activeThreads.delete(scope);
    cancelPending();
    remaining = 0;
    updateControls();
  }

  function advance() {
    if (!remaining) return;
    if (scope !== form.dataset.autocomplet3Thread || !visible(slot)) {
      stop();
      return;
    }
    // The build exposes a run only while T3 considers the suggestion eligible.
    const run = form.dataset.autocomplet3Run;
    if (pending && pending.run !== run) cancelPending();
    if (!run) return;

    const submit = ordinarySend(form);
    if (pending) {
      if (pending.readDraft() !== pending.text) {
        cancelPending();
        return;
      }
      if (!submit || submit.matches(':disabled,[aria-disabled="true"]')) return;

      cancelPending();
      sending.set(form, () => {
        sending.delete(form);
        remaining -= 1;
        if (remaining === 0) stop();
        else updateControls();
      });
      try {
        submit.click();
      } finally {
        sending.delete(form);
      }
      return;
    }

    // An enabled Send with a blank draft means there's already content to send.
    if (!submit?.disabled || run === lastAttempt) return;
    const button = form.querySelector('button[data-autocomplet3-suggestion]');
    const suggestion = suggestions.get(button);
    if (!suggestion?.text.trim() || suggestion.readDraft() !== '' || !visible(button) ||
        button.matches(':disabled,[aria-disabled="true"]')) return;

    lastAttempt = run;
    pending = { ...suggestion, run, timeout: setTimeout(cancelPending, 1500) };
    button.click();
    // Native Tab updates the draft ref synchronously. React enables Send on commit.
    if (suggestion.readDraft() !== suggestion.text) cancelPending();
  }

  slot.className = 'autocomplet3-controls';
  slot.title = 'AutoCompleT3²';
  mode.setAttribute('aria-label', 'Auto-send limit');
  mode.append(new Option('Fixed turns', 'fixed'), new Option('Unlimited', 'unlimited'));
  count.type = 'number';
  count.min = '1';
  count.max = String(Number.MAX_SAFE_INTEGER);
  count.value = '3';
  count.required = true;
  count.setAttribute('aria-label', 'Auto-send turn count');
  // Keep validation of the turn count independent of T3's message form.
  count.setAttribute('form', 'autocomplet3-detached-controls');
  slot.onkeydown = event => {
    event.stopPropagation();
    if (event.key === 'Enter' && event.target === count) {
      event.preventDefault();
      if (!event.repeat && !event.isComposing) toggle.click();
    }
  };
  toggle.type = 'button';
  status.setAttribute('role', 'status');
  mode.onchange = updateControls;
  count.oninput = updateControls;
  toggle.onclick = () => {
    if (remaining) return stop();
    if (!count.hidden && !count.validity.valid) return;
    activeThreads.get(scope)?.();
    activeThreads.set(scope, stop);
    remaining = mode.value === 'unlimited' ? Infinity : count.valueAsNumber;
    updateControls();
    observer.observe(form, {
      subtree: true,
      childList: true,
      attributeFilter: [
        'data-autocomplet3-thread', 'data-autocomplet3-run', 'data-autocomplet3-send',
        'data-autocomplet3-suggestion', 'disabled', 'aria-disabled', 'hidden', 'inert', 'aria-hidden',
      ],
    });
    advance();
  };
  slot.replaceChildren(mode, count, toggle, status);
  slot.hidden = false;
  updateControls();
  form.addEventListener('beforeinput', cancelPending, true);
  form.addEventListener('drop', cancelPending, true);
  form.addEventListener('paste', cancelPending, true);
  return () => {
    stop();
    form.removeEventListener('beforeinput', cancelPending, true);
    form.removeEventListener('drop', cancelPending, true);
    form.removeEventListener('paste', cancelPending, true);
    slot.onkeydown = null;
    slot.replaceChildren();
  };
}
