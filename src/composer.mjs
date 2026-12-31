const suggestions = new WeakMap();
const commands = new WeakMap();
let dispatching;
export const activeThreads = new Map();
export const mounted = new Map();
export const changes = new EventTarget();
export let isDismissed = () => false;

export function bindDismissals(check) {
  isDismissed = check;
}

export function setRun(scope, job) {
  if (job) activeThreads.set(scope, job);
  else activeThreads.delete(scope);
  mounted.get(scope)?.sync();
  changes.dispatchEvent(new CustomEvent('change', { detail: scope }));
}

export function accepted(scope, job) {
  if (activeThreads.get(scope) !== job) return;
  if (--job.remaining === 0) setRun(scope, null);
  else mounted.get(scope)?.updateTrigger();
}

// Only the native Send click below runs in this scope. Keep T3's unique ID
// and carry the marker across reloads without changing the prompt.
export function messageId(id) {
  return dispatching ? 'autocomplet3-' + id : id;
}

const undoIcons = {
  Undo: 'M9 5 3 11l6 6M3 11h11a7 7 0 0 1 7 7v1',
  Sending: 'M4 12h1m6.5 0h1m6.5 0h1',
  Sent: 'M4 12l5 5L20 6',
  Retry: 'M3 5v6h6M3 11a9 9 0 1 1 2 7',
};

export function useUndoAction(react, actions, Button, Tooltip, message) {
  const { canOperateThread, threadRef, onSendAppMessage } = actions;
  const [state, setState] = react.useState('Undo');
  if (!canOperateThread || !threadRef || !onSendAppMessage) return null;

  async function requestUndo(event) {
    event.stopPropagation();
    setState('Sending');
    setRun(JSON.stringify([threadRef.environmentId, threadRef.threadId]), null);
    // T3 queues a regular user message without touching the composer's draft.
    const time = new Date(message.createdAt).toLocaleTimeString();
    const prompt = `Undo only the changes from my ${time} prompt “${message.text}”. Keep unrelated and later edits intact.`;
    try {
      await onSendAppMessage(prompt);
      setState('Sent');
    } catch {
      setState('Retry');
    }
  }

  const label = {
    Undo: 'Undo auto-send',
    Sending: 'Sending undo request…',
    Sent: 'Undo request sent',
    Retry: 'Check the chat before retrying undo',
  }[state];
  const render = react.createElement(Button, {
    type: 'button', size: 'xs', variant: 'ghost', 'aria-label': label,
    disabled: state === 'Sending' || state === 'Sent', onClick: requestUndo,
  });
  const icon = react.createElement('svg', {
    className: 'size-3', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
    strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true,
  }, react.createElement('path', { d: undoIcons[state] }));
  return react.createElement(Tooltip, { render, label }, icon);
}

const maxTurns = 9_999_999;
const command = /^\/(autocomplete|autocomp|ac)(?=\s|$)/i;
const skill = /^(?:\$autocomplete|\/skill:autocomplete)(?=\s|$)/i;

function parseCommand(text) {
  const input = text.trim();
  const match = command.exec(input);
  if (!match) return;
  const action = input.slice(match[0].length).trim().toLowerCase();
  if (!action) return { type: 'toggle' };
  if (action === 'stop') return { type: 'stop' };
  if (['inf', 'infinity', 'infinite', '∞', 'unlimited'].includes(action)) {
    return { type: 'start', limit: Infinity };
  }
  const limit = Number(action);
  if (!/^\d+$/.test(action) || limit < 1 || limit > maxTurns) {
    return { type: 'error', message: 'Enter a whole number from 1 to 9,999,999, inf or stop.' };
  }
  return { type: 'start', limit };
}

export function isSkill(item) {
  return item.name === 'autocomplete' && item.enabled !== false &&
    item.description?.includes('T3 AutoComplete²');
}

export function receiveSkill(form, skills) {
  const control = commands.get(form);
  if (control) control.skillEnabled = skills.some(isSkill);
}

export function pairedCommand(message) {
  if (message.createdBy !== 'user' || !['mobile', 'web'].includes(message.creationSource) ||
      message.senderThreadId || message.scheduledTaskId || message.notification || message.linkedSender ||
      message.attachments.length || message.context?.records?.length || message.context?.guest ||
      !skill.test(message.text.trim())) return;
  return parseCommand(message.text.trim().replace(skill, '/autocomplete'));
}

export function canSend(text) {
  return text?.trim() && !command.test(text.trim()) && !skill.test(text.trim());
}

export function slashItem(formRef, query) {
  // Keep one menu entry, with an exact match for either short spelling.
  const name = command.exec('/' + query)?.[1].toLowerCase() ?? 'autocomplete';
  return {
    id: 'slash:autocomplete', type: 'slash-command', command: name,
    label: '/' + name, description: 'Auto-send Tab suggestions',
    select: () => commands.get(formRef.current)?.toggle(),
  };
}

// Return a local result in T3's submission format, or defer to normal Send.
export function submitCommand(form, text, replace, attached, event, toast) {
  const control = commands.get(form);
  const action = parseCommand(control?.skillEnabled ? text.trim().replace(skill, '/autocomplete') : text);
  if (!action) return;
  event?.preventDefault();
  let validationMessage = null;
  if (!control) validationMessage = 'Open an existing thread to use auto-send.';
  else if (attached) validationMessage = 'Remove attached context to use auto-send.';
  else if (action.type === 'error') validationMessage = action.message;
  else if (replace(0, text.length, '', { expectedText: text, focusEditorAfterReplace: false })) {
    if (action.type === 'toggle') control.toggle();
    else if (action.type === 'stop') control.stop();
    else control.begin(action.limit);
  }
  if (validationMessage) toast.add({ type: 'warning', title: validationMessage });
  return { didDispatch: false, validationMessage: null };
}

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
  if (dispatching && dispatching.form === form) dispatching.accept();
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
export function mountComposer(slot, pin) {
  const form = slot?.closest('form');
  const scope = form?.dataset.autocomplet3Thread;
  if (!scope) return;

  slot.className = 'autocomplet3-controls';
  slot.innerHTML = `
    <button type="button" class="ac-trigger">
      <span role="status"></span>
    </button>
    <div popover="auto" role="dialog" aria-label="Auto-send"
         class="ac-panel dropdown-glass rounded-lg shadow-[0_16px_40px_-18px_rgb(0_0_0/55%)] dark:shadow-[0_18px_44px_-18px_rgb(0_0_0/80%)]">
      <div class="ac-settings">
        <div class="font-medium text-muted-foreground text-xs">Auto-send</div>
        <div class="ac-presets flex rounded-lg bg-input/40 p-0.5" role="group" aria-label="Turn limit">
          ${[1, 3, 5, 10].map(n => `<button type="button" value="${n}" aria-label="${n} ${n === 1 ? 'turn' : 'turns'}">${n}</button>`).join('')}
          <button type="button" class="ac-unlimited" aria-label="Unlimited" title="Unlimited">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
              <path d="M12 12C9 8 8 6.5 6 6.5a5.5 5.5 0 0 0 0 11c4 0 8-11 12-11a5.5 5.5 0 0 1 0 11c-2 0-3-1.5-6-5.5Z"/>
            </svg>
          </button>
        </div>
      </div>
      <div class="ac-footer">
        <div class="ac-stepper">
          <button type="button" aria-label="Fewer turns">−</button>
          <input type="number" inputmode="numeric" enterkeyhint="done" min="1" max="${maxTurns}" value="3" required
                 aria-label="Auto-send turn count" form="autocomplet3-detached-controls">
          <button type="button" aria-label="More turns">+</button>
        </div>
        <span class="ac-unit"></span>
        <button type="button" class="ac-start" hidden>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor"
               stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M6 4.5a1 1 0 0 1 1.5-.86l13 7.5a1 1 0 0 1 0 1.72l-13 7.5A1 1 0 0 1 6 19.5Z"/></svg>
          Start
        </button>
      </div>
    </div>`;
  const trigger = slot.querySelector('.ac-trigger');
  const status = trigger.querySelector('span');
  const panel = slot.querySelector('[popover]');
  const presets = panel.querySelectorAll('.ac-presets button[value]');
  const unit = panel.querySelector('.ac-unit');
  const stepper = panel.querySelector('.ac-stepper');
  const [less, more] = stepper.querySelectorAll('button');
  const count = stepper.querySelector('input');
  const unlimited = panel.querySelector('.ac-unlimited');
  const start = panel.querySelector('.ac-start');
  const observer = new MutationObserver(advance);
  let job;
  let pending;

  function updateTrigger() {
    const remaining = job?.remaining ?? 0;
    pin(remaining > 0 || panel.matches(':popover-open'));
    const limit = remaining === Infinity ? 'unlimited' : `${remaining} left`;
    const description = remaining ? `Stop auto-send (${limit})` : 'Auto-send suggestions';
    trigger.title = description;
    trigger.setAttribute('aria-label', description);
    trigger.setAttribute('aria-pressed', String(remaining > 0));
    trigger.setAttribute('aria-haspopup', remaining ? 'false' : 'dialog');
    status.textContent = remaining === Infinity ? '∞' : remaining || '⇥';
  }

  function updateOptions(editing) {
    const value = count.valueAsNumber;
    for (const preset of presets) {
      preset.setAttribute('aria-pressed', String(Number(preset.value) === value));
    }
    unit.textContent = value === 1 ? 'turn' : 'turns';
    start.hidden = !editing;
    start.disabled = !count.validity.valid;
    less.disabled = !count.validity.valid || value <= 1;
    more.disabled = !count.validity.valid || value >= maxTurns;
  }

  function cancelPending() {
    if (!pending) return;
    clearTimeout(pending.timeout);
    pending = undefined;
  }

  function stop() {
    setRun(scope, null);
  }

  function advance() {
    if (!job || job.sending || mounted.get(scope) !== control ||
        scope !== form.dataset.autocomplet3Thread || !visible(slot)) return;
    // The build exposes a run only while T3 considers the suggestion eligible.
    const run = form.dataset.autocomplet3Run;
    if (pending && pending.run !== run) cancelPending();
    if (!run || (job.remoteRun && job.remoteRun !== run)) return;

    const submit = ordinarySend(form);
    if (pending) {
      if (pending.readDraft() !== pending.text) {
        cancelPending();
        return;
      }
      if (!submit || submit.matches(':disabled,[aria-disabled="true"]')) return;

      cancelPending();
      const current = job;
      dispatching = {
        form,
        accept() {
          dispatching = undefined;
          accepted(scope, current);
        },
      };
      try {
        submit.click();
      } finally {
        dispatching = undefined;
      }
      return;
    }

    // An enabled Send with a blank draft means there's already content to send.
    if (!submit?.disabled || run === job.lastAttempt) return;
    const button = form.querySelector('button[data-autocomplet3-suggestion]');
    const suggestion = suggestions.get(button);
    if (!canSend(suggestion?.text) ||
        suggestion.readDraft() !== '' || !visible(button) ||
        button.matches(':disabled,[aria-disabled="true"]')) return;

    job.lastAttempt = run;
    pending = { ...suggestion, run, timeout: setTimeout(cancelPending, 1500) };
    button.click();
    // Native Tab updates the draft ref synchronously. React enables Send on commit.
    if (suggestion.readDraft() !== suggestion.text) cancelPending();
  }

  trigger.popoverTargetElement = panel;
  trigger.onclick = event => {
    if (!job) return;
    event.preventDefault();
    stop();
  };
  panel.onbeforetoggle = event => {
    if (event.newState !== 'open') return;
    pin(true);
    if (!count.validity.valid) count.value = count.defaultValue;
    updateOptions(false);
  };
  panel.ontoggle = () => {
    pin(!!job || panel.matches(':popover-open'));
    if (!panel.matches(':popover-open') || !trigger.matches(':focus-visible')) return;
    count.focus({ preventScroll: true });
    count.select();
  };
  slot.onkeydown = event => {
    event.stopPropagation();
    if (event.key === 'Enter' && event.target === count) {
      event.preventDefault();
      if (!event.repeat && !event.isComposing && count.validity.valid) begin(count.valueAsNumber);
    }
  };
  count.onclick = () => count.select();
  count.oninput = () => updateOptions(true);
  less.onclick = () => { count.stepDown(); updateOptions(true); count.focus(); };
  more.onclick = () => { count.stepUp(); updateOptions(true); count.focus(); };
  start.onclick = () => begin(count.valueAsNumber);
  unlimited.onclick = () => begin(Infinity);
  for (const preset of presets) {
    preset.onclick = () => {
      count.value = preset.value;
      begin(count.valueAsNumber);
    };
  }

  function begin(limit) {
    panel.hidePopover();
    trigger.focus({ preventScroll: true });
    setRun(scope, { remaining: limit, lastAttempt: job?.lastAttempt });
  }

  function sync() {
    observer.disconnect();
    cancelPending();
    job = activeThreads.get(scope);
    updateTrigger();
    if (!job) return;
    observer.observe(form, {
      subtree: true,
      childList: true,
      attributeFilter: [
        'data-autocomplet3-thread', 'data-autocomplet3-run', 'data-autocomplet3-send',
        'data-autocomplet3-suggestion', 'disabled', 'aria-disabled', 'hidden', 'inert', 'aria-hidden',
      ],
    });
    advance();
  }

  const control = { begin, stop, sync, updateTrigger, advance, toggle: () => trigger.click() };
  commands.set(form, control);
  mounted.set(scope, control);
  sync();
  form.addEventListener('beforeinput', cancelPending, true);
  form.addEventListener('drop', cancelPending, true);
  form.addEventListener('paste', cancelPending, true);
  return () => {
    commands.delete(form);
    panel.ontoggle = null;
    observer.disconnect();
    cancelPending();
    if (mounted.get(scope) === control) {
      mounted.delete(scope);
      changes.dispatchEvent(new CustomEvent('change', { detail: scope }));
    }
    pin(false);
    form.removeEventListener('beforeinput', cancelPending, true);
    form.removeEventListener('drop', cancelPending, true);
    form.removeEventListener('paste', cancelPending, true);
    slot.onkeydown = null;
    slot.replaceChildren();
  };
}
