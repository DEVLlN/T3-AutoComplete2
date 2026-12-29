const formSelector = 'form[data-autocomplet3-thread]';
const controlsSelector = '[data-autocomplet3-controls]';
const suggestionSelector = '[data-autocomplet3-suggestion]';
const sendSelector = 'button[type="submit"][data-autocomplet3-send="true"]';
const suggestions = new WeakMap();
const composers = new Map();
let scheduled = false;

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

function visible(element) {
  return element?.isConnected && element.getClientRects().length > 0 &&
    !element.closest('[hidden], [inert], [aria-hidden="true"]') &&
    getComputedStyle(element).visibility === 'visible';
}

function ordinarySend(form) {
  const buttons = [...form.querySelectorAll(sendSelector)].filter(button => button.form === form && visible(button));
  return buttons.length === 1 ? buttons[0] : null;
}

function resetPending(state) {
  if (state.pending) clearTimeout(state.pending.timeout);
  state.pending = null;
}

function stop(state) {
  resetPending(state);
  state.remaining = 0;
}

function updateControls(state) {
  const running = state.remaining > 0;
  state.mode.disabled = running;
  state.count.disabled = running;
  state.count.hidden = state.mode.value === 'unlimited';
  state.toggle.disabled = !running && !state.count.hidden && !state.count.checkValidity();
  state.toggle.textContent = running ? 'Stop auto-send' : 'Start auto-send';
  state.toggle.setAttribute('aria-pressed', String(running));
  state.status.textContent = running && Number.isFinite(state.remaining) ? `${state.remaining} left` : '';
}

function mount(form, slot) {
  const doc = form.ownerDocument;
  const controls = doc.createElement('div');
  const mode = doc.createElement('select');
  const count = doc.createElement('input');
  const toggle = doc.createElement('button');
  const status = doc.createElement('span');
  const state = {
    scope: form.dataset.autocomplet3Thread,
    slot, controls, mode, count, toggle, status,
    remaining: 0,
    attempted: new Set(),
    pending: null,
  };

  controls.className = 'autocomplet3-controls';
  controls.title = 'AutoCompleT3^2';
  mode.setAttribute('aria-label', 'Auto-send limit');
  mode.append(new Option('Fixed turns', 'fixed'), new Option('Unlimited', 'unlimited'));
  count.type = 'number';
  count.min = '1';
  count.max = String(Number.MAX_SAFE_INTEGER);
  count.step = '1';
  count.value = '3';
  count.required = true;
  count.setAttribute('aria-label', 'Auto-send turn count');
  // Keep the add-on input out of the native message form's validation and Enter handling.
  count.setAttribute('form', 'autocomplet3-detached-controls');
  controls.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'Enter' && event.target === count) {
      event.preventDefault();
      toggle.click();
    }
  });
  toggle.type = 'button';
  status.setAttribute('role', 'status');
  mode.addEventListener('change', () => updateControls(state));
  count.addEventListener('input', () => updateControls(state));
  toggle.addEventListener('click', () => {
    if (state.remaining > 0) stop(state);
    else if (state.scope === form.dataset.autocomplet3Thread) {
      if (mode.value === 'unlimited') state.remaining = Infinity;
      else if (count.checkValidity()) state.remaining = count.valueAsNumber;
    }
    updateControls(state);
    schedule();
  });
  controls.append(mode, count, toggle, status);
  slot.append(controls);
  slot.hidden = false;
  updateControls(state);
  return state;
}

function advance(form, state) {
  const run = form.dataset.autocomplet3Run;
  if (!run || state.remaining === 0 || !visible(form)) return;
  const submit = ordinarySend(form);

  if (state.pending) {
    const { suggestion, run: pendingRun, accepted } = state.pending;
    if (pendingRun !== run) {
      resetPending(state);
      return;
    }
    const draft = suggestion.readDraft();
    if (!accepted && draft === '') return;
    if (draft !== suggestion.text) {
      resetPending(state);
      return;
    }
    state.pending.accepted = true;
    if (!submit || submit.matches(':disabled,[aria-disabled="true"]')) return;
    resetPending(state);
    state.remaining -= 1;
    updateControls(state);
    submit.click();
    return;
  }

  // With a blank draft, an enabled Send control means T3 can send other content.
  if (!submit?.disabled || state.attempted.has(run)) return;
  const button = form.querySelector(suggestionSelector);
  const suggestion = suggestions.get(button);
  if (!visible(button) || button.matches(':disabled,[aria-disabled="true"]') ||
      !suggestion?.text.trim() || suggestion.readDraft() !== '') return;

  state.attempted.add(run);
  const timeout = setTimeout(() => {
    resetPending(state);
  }, 1500);
  state.pending = { suggestion, run, timeout, accepted: false };
  button.click();
  schedule();
}

function schedule() {
  if (scheduled) return;
  scheduled = true;
  setTimeout(() => {
    scheduled = false;
    for (const [form, state] of composers) {
      if (!form.isConnected || state.scope !== form.dataset.autocomplet3Thread || !form.contains(state.slot)) {
        stop(state);
        state.controls.remove();
        state.slot.hidden = true;
        composers.delete(form);
      }
    }
    for (const form of document.querySelectorAll(formSelector)) {
      const slot = form.querySelector(controlsSelector);
      if (!slot) continue;
      let state = composers.get(form);
      if (!state) {
        if (!visible(form)) continue;
        state = mount(form, slot);
        composers.set(form, state);
      }
      advance(form, state);
    }
  }, 0);
}

const observer = new MutationObserver(schedule);
observer.observe(document.documentElement, {
  subtree: true,
  childList: true,
  attributes: true,
  attributeFilter: [
    'data-autocomplet3-thread', 'data-autocomplet3-run', 'data-autocomplet3-send', 'data-autocomplet3-suggestion',
    'disabled', 'aria-disabled', 'hidden', 'inert', 'aria-hidden',
  ],
});
schedule();
