import { randomUUID } from 'node:crypto';
import { parseCommand } from './composer.mjs';

// State lives in the host, independent of the connection that issued /ac.
const sessions = new Map();
const suggestions = new Map();
const controlMessage = Symbol('auto-complete command');
const automatic = Symbol('automatic send');

export function readControl(cmd) {
  if (cmd.createdBy !== 'user' || !['mobile', 'web'].includes(cmd.creationSource)) return;
  const message = cmd.type === 'thread.create' ? cmd.initialMessage : cmd.type === 'message.dispatch' ? cmd : null;
  if (!message || message.guestMessageId || message.senderThreadId || message.notification || message.scheduledTaskId) return;
  return parseCommand(message.text);
}

export function* control(cmd, action, service, Effect, RequestError) {
  const { threadId, commandId } = cmd;
  if (cmd.type === 'thread.create') {
    return yield* new RequestError({ message: 'Open an existing thread to use auto-complete.' });
  }
  if (action.type === 'error') return yield* new RequestError({ message: action.message });
  if (cmd.attachments.length || cmd.context?.records?.length || cmd.context?.guest) {
    return yield* new RequestError({ message: 'Send the auto-complete command without attachments or context.' });
  }
  const shell = yield* service.getThreadShell(threadId);
  if (!shell || shell.archivedAt || shell.deletedAt) {
    return yield* new RequestError({ message: 'Open an existing thread to use auto-complete.' });
  }
  const expected = shell.activeRunId ?? shell.latestRunId;
  if (action.type === 'start' && !shell.activeRunId &&
      (!expected || suggestions.get(threadId)?.runId !== expected) && !(yield* service.hasReceipt(commandId))) {
    return yield* new RequestError({ message: 'Wait for a Tab suggestion or send the command during a reply.' });
  }
  // The visit gives the command a replay-safe receipt. Only our own visits
  // carry the private symbol that acknowledges a stock client's pending send.
  const receipt = yield* service.dispatch({
    type: 'thread.visit', threadId, commandId, visitedAt: new Date().toISOString(),
    [controlMessage]: { cmd, providerInstanceId: shell.providerInstanceId },
  });
  if (receipt.replayed) return receipt;
  sessions.delete(threadId);
  if (action.type === 'start') {
    const state = {
      service, run: Effect.runPromiseWith(yield* Effect.context()),
      source: cmd.creationSource, remaining: action.limit, mode: shell.runtimeMode,
      model: shell.modelSelection.model, provider: shell.modelSelection.instanceId,
      expected, busy: false,
    };
    sessions.set(threadId, state);
    advance(threadId);
  }
  return receipt;
}

export function* acknowledge(visit, emit, clock) {
  const control = visit[controlMessage];
  if (!control) return;
  const { cmd, providerInstanceId } = control;
  const { threadId } = visit;
  const visitedAt = yield* clock;
  yield* emit({
    type: 'message.updated', threadId, providerInstanceId, occurredAt: visitedAt,
    payload: {
      id: cmd.messageId, threadId, role: 'user', text: cmd.text, attachments: [],
      createdBy: cmd.createdBy, creationSource: cmd.creationSource,
      runId: null, nodeId: null, streaming: false, createdAt: visitedAt, updatedAt: visitedAt,
    },
  });
}

// Only native provider events enter this cache. Match T3's 256-thread bound.
export function suggest({ threadId, runId, text }) {
  suggestions.delete(threadId);
  if (!text.trim() || text.trimStart().startsWith('/')) return;
  suggestions.set(threadId, { runId, text });
  if (suggestions.size > 256) suggestions.delete(suggestions.keys().next().value);
  advance(threadId);
}

function advance(threadId) {
  const state = sessions.get(threadId);
  const suggestion = suggestions.get(threadId);
  if (!state || state.busy || !suggestion || suggestion.runId !== state.expected) return;
  state.busy = true;
  setImmediate(async () => {
    const commandId = 'autocomplet3-' + randomUUID();
    try {
      if (sessions.get(threadId) !== state || suggestions.get(threadId) !== suggestion) return;
      const result = await state.run(state.service.dispatch({
        type: 'message.dispatch', commandId, threadId, messageId: commandId,
        text: suggestion.text, attachments: [], createdBy: 'user', creationSource: state.source,
        dispatchMode: { type: 'start_immediately' },
        [automatic]: { state, suggestion },
      }));
      if (sessions.get(threadId) !== state) return;
      const run = result.storedEvents.find(({ event }) =>
        event.type === 'run.created' && event.payload.userMessageId === commandId);
      if (!run || --state.remaining === 0) sessions.delete(threadId);
      else state.expected = run.event.payload.id;
    } catch (error) {
      if (sessions.get(threadId) === state) sessions.delete(threadId);
      console.warn('Auto-complete stopped before the next turn.', error._tag ?? error.name);
    } finally {
      state.busy = false;
      advance(threadId);
    }
  });
}

// This runs inside T3's per-thread dispatch lock, after authorization and
// receipt replay. Recheck the exact source run here, not just on notification.
export function* guard(cmd, store, DispatchError) {
  const { commandId, threadId, type } = cmd;
  if (cmd[controlMessage]) {
    const id = cmd[controlMessage].cmd.messageId;
    if ((yield* store.getMessagesById(threadId, [id])).has(id)) {
      return yield* new DispatchError({ commandId, commandType: type, cause: 'Message already exists.' });
    }
    sessions.delete(threadId);
    return;
  }
  const job = cmd[automatic];
  if (!job) {
    if (['message.dispatch', 'thread.stop', 'run.interrupt', 'thread.delete',
      'thread.archive', 'thread.settle', 'thread.runtime-mode.set', 'thread.interaction-mode.set',
      'thread.tool-overrides.set', 'thread.model-selection.set', 'provider-session.detach'].includes(type)) {
      suggestions.delete(threadId);
      sessions.delete(threadId);
    }
    return;
  }
  const { state, suggestion } = job;
  const shell = yield* store.getThreadShell(threadId);
  const { runs } = yield* store.getThreadRecords(threadId, ['runs'], { runIds: [suggestion.runId] });
  if (sessions.get(threadId) !== state || suggestions.get(threadId) !== suggestion ||
      !shell || shell.archivedAt || shell.deletedAt || shell.activeRunId || shell.pendingRuntimeRequest ||
      shell.latestRunId !== suggestion.runId || shell.latestRunStopRequested ||
      shell.runtimeMode !== state.mode || shell.modelSelection.instanceId !== state.provider ||
      shell.modelSelection.model !== state.model ||
      !runs.some(run => run.id === suggestion.runId && run.status === 'completed')) {
    return yield* new DispatchError({ commandId, commandType: type, cause: 'Auto-complete suggestion expired.' });
  }
  suggestions.delete(threadId);
}
