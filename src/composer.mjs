const suggestions = new WeakMap();
const activeThreads = new Map();
const commands = new WeakMap();
let dispatching;

// Only the native Send click below runs in this scope. Keep T3's unique ID
// and carry the marker across reloads without changing the prompt.
export function messageId(id) {
  return dispatching ? 'autocomplet3-' + id : id;
}

const maxTurns = 9_999_999;
const command = /^\/(autocomplete|autocomp|ac)(?=\s|$)/i;
const skill = /^(?:\$autocomplete|\/skill:autocomplete)(?=\s|$)/i;

// The local composer and the optional host parse the same slash commands.
export function parseCommand(text) {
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

// The first snapshot is history. Track messages because T3 can deliver a
// paired command as steering within an existing run.
export function receiveSkill(form, projection, skills) {
  const control = commands.get(form);
  if (!control || !projection) return;
  const { messages, runs, thread } = projection;
  if (thread.id !== control.threadId) return;
  control.skillEnabled = skills.some(item => item.name === 'autocomplete' &&
    item.enabled !== false && item.description?.includes('T3 AutoComplete²'));
  const run = runs.at(-1);
  if (!run) return;
  const aborted = ['failed', 'interrupted', 'cancelled', 'canceled'].includes(run.status);
  if (control.remoteRun && (!control.skillEnabled || aborted)) control.stop();
  const message = messages.findLast(item => item.role === 'user');
  const previous = control.lastUser;
  if (!message || message.id === previous?.id || message.runId !== run.id) return;
  if (previous && message.createdAt < previous.createdAt) return;
  control.lastUser = { id: message.id, createdAt: message.createdAt };
  if (!previous || aborted) return;
  if (message.id.startsWith('autocomplet3-')) {
    if (control.remoteRun) control.remoteRun = run.id;
    return;
  }
  // A manual turn takes over from a paired run, including a new stop request.
  if (control.remoteRun) control.stop();
  if (!control.skillEnabled || message.createdBy !== 'user' || !['mobile', 'web'].includes(message.creationSource) ||
      message.senderThreadId || message.scheduledTaskId || message.notification || message.linkedSender ||
      message.attachments.length || message.context?.records?.length || message.context?.guest ||
      !skill.test(message.text.trim())) return;
  const action = parseCommand(message.text.trim().replace(skill, '/autocomplete'));
  if (action.type === 'stop') control.stop();
  else if (action.type === 'start') control.begin(action.limit, run.id);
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
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
           stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="m16 2 4 4-4 4M4 11V10a4 4 0 0 1 4-4h12M8 22l-4-4 4-4m12-1v1a4 4 0 0 1-4 4H4"/>
      </svg>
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
  let remaining = 0;
  let lastAttempt;
  let pending;

  function updateTrigger() {
    pin(remaining > 0 || panel.matches(':popover-open'));
    const limit = remaining === Infinity ? 'unlimited' : `${remaining} left`;
    const description = remaining ? `Stop auto-send (${limit})` : 'Auto-send suggestions';
    trigger.title = description;
    trigger.setAttribute('aria-label', description);
    trigger.setAttribute('aria-pressed', String(remaining > 0));
    trigger.setAttribute('aria-haspopup', remaining ? 'false' : 'dialog');
    status.textContent = remaining === Infinity ? '∞' : remaining || '';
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
    observer.disconnect();
    control.remoteRun = null;
    if (activeThreads.get(scope) === stop) activeThreads.delete(scope);
    cancelPending();
    remaining = 0;
    updateTrigger();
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
    if (!run || (control.remoteRun && control.remoteRun !== run)) return;

    const submit = ordinarySend(form);
    if (pending) {
      if (pending.readDraft() !== pending.text) {
        cancelPending();
        return;
      }
      if (!submit || submit.matches(':disabled,[aria-disabled="true"]')) return;

      cancelPending();
      dispatching = {
        form,
        accept() {
          dispatching = undefined;
          remaining -= 1;
          if (remaining === 0) stop();
          else updateTrigger();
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
    if (!submit?.disabled || run === lastAttempt) return;
    const button = form.querySelector('button[data-autocomplet3-suggestion]');
    const suggestion = suggestions.get(button);
    if (!suggestion?.text.trim() || command.test(suggestion.text.trim()) || skill.test(suggestion.text.trim()) ||
        suggestion.readDraft() !== '' || !visible(button) ||
        button.matches(':disabled,[aria-disabled="true"]')) return;

    lastAttempt = run;
    pending = { ...suggestion, run, timeout: setTimeout(cancelPending, 1500) };
    button.click();
    // Native Tab updates the draft ref synchronously. React enables Send on commit.
    if (suggestion.readDraft() !== suggestion.text) cancelPending();
  }

  trigger.popoverTargetElement = panel;
  trigger.onclick = event => {
    if (!remaining) return;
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
    pin(remaining > 0 || panel.matches(':popover-open'));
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

  function begin(limit, remoteRun) {
    panel.hidePopover();
    if (!remoteRun) trigger.focus({ preventScroll: true });
    activeThreads.get(scope)?.();
    control.remoteRun = remoteRun;
    activeThreads.set(scope, stop);
    remaining = limit;
    updateTrigger();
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

  const control = { begin, stop, threadId: JSON.parse(scope)[1], toggle: () => trigger.click() };
  commands.set(form, control);
  updateTrigger();
  form.addEventListener('beforeinput', cancelPending, true);
  form.addEventListener('drop', cancelPending, true);
  form.addEventListener('paste', cancelPending, true);
  return () => {
    commands.delete(form);
    panel.ontoggle = null;
    stop();
    pin(false);
    form.removeEventListener('beforeinput', cancelPending, true);
    form.removeEventListener('drop', cancelPending, true);
    form.removeEventListener('paste', cancelPending, true);
    slot.onkeydown = null;
    slot.replaceChildren();
  };
}
