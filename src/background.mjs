import {
  accepted, activeThreads, canSend, changes, isDismissed, isSkill, mounted, pairedCommand, setRun,
} from './composer.mjs';

function hasDraft(draft) {
  return draft && (draft.prompt || draft.replyTo || [
    'images', 'files', 'persistedAttachments', 'terminalContexts', 'previewAnnotations',
    'reviewComments', 'threadContexts', 'environmentContexts',
  ].some(key => draft[key]?.length));
}

function skillAvailable(provider, cwd, disabled) {
  if (!provider?.enabled || disabled?.includes('autocomplete')) return false;
  const allowed = item => isSkill(item) && !disabled?.includes(item.path);
  const workspaces = provider.workspaceSnapshots ?? [];
  const workspace = workspaces.find(item => item.cwd === cwd);
  if (workspace) return workspace.skills.some(allowed);
  // Some T3 versions omit descriptions in the global catalog. Only accept a
  // user skill if the same path has been identified in a workspace.
  return provider.skills?.some(item => item.scope === 'user' && item.enabled !== false &&
    item.name === 'autocomplete' && (allowed(item) || workspaces.some(ws =>
      ws.skills.some(other => other.path === item.path && allowed(other)))));
}

export function connectBackground({ registry, shells, details, config, turn, orchestration, execute, drafts }) {
  const environments = new Map();

  function listen(environmentId) {
    const shell = shells.stateValueAtom(environmentId);
    const watches = new Map();
    let previous;
    let generation;

    function release(scope) {
      const watch = watches.get(scope);
      watches.delete(scope);
      watch?.unsubscribe();
      watch?.unsubscribeSuggestion?.();
    }

    function reset() {
      previous = undefined;
      for (const scope of watches.keys()) {
        release(scope);
        if (activeThreads.has(scope)) setRun(scope, null);
      }
    }

    async function send(scope, job, thread, text) {
      job.lastAttempt = thread.latestRunId;
      job.sending = true;
      try {
        const result = await execute(registry, turn.startTurn, {
          environmentId,
          input: {
            threadId: thread.id, commandId: crypto.randomUUID(),
            message: { messageId: 'autocomplet3-' + crypto.randomUUID(), role: 'user', text, attachments: [] },
            runtimeMode: thread.runtimeMode, interactionMode: thread.interactionMode,
            dispatchMode: 'start', resendAfterSocketLoss: false,
          },
        }, { reportFailure: false });
        if (activeThreads.get(scope) !== job) return;
        if (result._tag !== 'Success') return setRun(scope, null);
        accepted(scope, job);
      } catch {
        // Delivery is uncertain. Never retry a potentially billable turn.
        if (activeThreads.get(scope) === job) setRun(scope, null);
      } finally {
        job.sending = false;
        schedule();
      }
    }

    function refresh(thread, snapshot, settings, fresh) {
      const scope = JSON.stringify([environmentId, thread.id]);
      let job = activeThreads.get(scope);
      let watch = watches.get(scope);
      if (!fresh && !job && !watch) return;
      if (!settings?.promptSuggestionsEnabled || thread.archivedAt || thread.deletedAt ||
          thread.latestRunStopRequested || ['failed', 'interrupted', 'cancelled', 'canceled'].includes(thread.status)) {
        if (job) setRun(scope, null);
        return release(scope);
      }

      let enabled;
      if (fresh || watch?.pending || job?.remoteRun) {
        const provider = registry.get(config.providersByEnvironmentAtom).get(environmentId)
          ?.find(item => item.instanceId === thread.providerInstanceId);
        const cwd = thread.worktreePath ?? snapshot.projects.find(item => item.id === thread.projectId)?.workspaceRoot;
        enabled = skillAvailable(provider, cwd, settings.disabledSkills);
        if (!enabled && (!job || job.remoteRun)) {
          if (job) setRun(scope, null);
          return release(scope);
        }
      }
      const ref = { environmentId, threadId: thread.id };
      if (!watch) {
        const atom = details.stateAtom(ref);
        watch = { atom, unsubscribe: registry.subscribe(atom, schedule) };
        watches.set(scope, watch);
      }
      if (fresh) watch.pending = true;
      if (!job && !watch.pending) return release(scope);

      const state = registry.get(watch.atom);
      const projection = state.status === 'live' && state.data.value;
      if (!projection || projection.thread.id !== thread.id) return;
      const run = projection.runs.at(-1);
      const message = projection.messages.findLast(item => item.role === 'user');
      // Shell and detail updates can arrive in either order, including steering.
      if (!run || run.id !== thread.latestRunId || !message ||
          message.createdAt.epochMilliseconds !== thread.latestUserAuthoredMessageAt?.epochMilliseconds) return;

      if (watch.pending) {
        if (message.runId !== run.id) return;
        watch.pending = false;
        if (message.id.startsWith('autocomplet3-')) {
          if (job?.remoteRun) job.remoteRun = run.id;
        } else {
          const action = enabled && pairedCommand(message);
          if (action?.type === 'start') {
            job = { remaining: action.limit, remoteRun: run.id };
            setRun(scope, job);
          } else if (job?.remoteRun || action?.type === 'stop') {
            setRun(scope, null);
            return release(scope);
          }
        }
        if (!job) return release(scope);
      }
      if (job.remoteRun && job.remoteRun !== run.id) {
        setRun(scope, null);
        return release(scope);
      }

      const control = mounted.get(scope);
      if (control) {
        control.advance();
        return;
      }
      if (job.sending || job.lastAttempt === run.id || isDismissed(environmentId, run.id) || run.status !== 'completed' ||
          thread.status !== 'completed' || thread.activeRunId || thread.pendingRuntimeRequest ||
          thread.pendingGuestMessageCount || thread.hasActionableProposedPlan || message.runId !== run.id ||
          hasDraft(drafts.getState().getComposerDraft(ref))) return;
      if (!watch.suggestion) {
        watch.suggestion = orchestration.v2.promptSuggestion({ environmentId, input: { threadId: thread.id } });
        watch.unsubscribeSuggestion = registry.subscribe(watch.suggestion, schedule);
      }
      const result = registry.get(watch.suggestion);
      if (result._tag !== 'Success' || result.value?.runId !== run.id || !canSend(result.value.text)) return;
      void send(scope, job, thread, result.value.text);
    }

    // Only inspect details for armed threads or new user messages. Initial
    // snapshots, reconnects and restored threads never replay old commands.
    function update() {
      const state = registry.get(shell);
      const snapshot = state.snapshot.value;
      if (state.status !== 'live' || !snapshot) return reset();
      if (generation !== state.generation) reset();
      generation = state.generation;
      const settings = registry.get(config.serverConfigsAtom).get(environmentId)?.settings;
      const current = new Map();
      for (const thread of snapshot.threads) {
        const time = thread.latestUserAuthoredMessageAt?.epochMilliseconds ?? 0;
        const last = previous?.get(thread.id);
        current.set(thread.id, Math.max(time, last ?? 0));
        refresh(thread, snapshot, settings, last !== undefined && time > last);
      }
      previous = current;
      for (const scope of watches.keys()) {
        if (current.has(JSON.parse(scope)[1])) continue;
        release(scope);
        if (activeThreads.has(scope)) setRun(scope, null);
      }
    }

    let queued = false;
    function schedule() {
      if (queued) return;
      queued = true;
      queueMicrotask(() => {
        queued = false;
        if (environments.has(environmentId)) update();
      });
    }
    const unsubscribe = registry.subscribe(shell, schedule);
    return { schedule, close() { unsubscribe(); reset(); } };
  }

  function syncEnvironments() {
    const servers = registry.get(config.serverConfigsAtom);
    for (const [id, listener] of environments) {
      if (servers.has(id)) continue;
      environments.delete(id);
      listener.close();
    }
    for (const id of servers.keys()) {
      if (!environments.has(id)) environments.set(id, listen(id));
      environments.get(id).schedule();
    }
  }
  changes.addEventListener('change', event => environments.get(JSON.parse(event.detail)[0])?.schedule());
  registry.subscribe(config.providersByEnvironmentAtom, syncEnvironments);
  registry.subscribe(config.serverConfigsAtom, syncEnvironments);
  syncEnvironments();
}
