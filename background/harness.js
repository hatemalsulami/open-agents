// Runs a task with an agent app on this computer (Claude Code) instead of a
// model API. The connector service starts the app; this module sends the
// prompt, relays the app's steps to the panel, and can stop it. The app keeps
// its own sign-in, so the user's subscription is used by the vendor's own app.

import { connectorRequest, forgetRun, registerRun, wakeConnector } from './connector.js';

const SERVICE_HELP =
  'Start it in a terminal, from the open-agents folder: npm run connector — and leave that window open. ' +
  'To have it start by itself whenever you sign in to this computer, run once: npm run connector:install';

/**
 * @param {{ prompt: string, resume?: string, context?: object, onEvent: (event: object) => void, fast?: boolean }} options
 *   `fast` asks for the quicker model, for a spoken command the person is waiting on.
 *   `quick` is the person's Fast switch: the same model, thinking less between steps.
 *   `context` (see createRunContext) is where this agent works; its calls are kept to it.
 * @returns {{ done: Promise<{ conversation?: string, stopped: boolean }>, stop: () => void }}
 */
export function runWithClaudeCode({ prompt, resume, context, onEvent, fast = false, quick = false }) {
  let stopped = false;
  let runId = null;

  const fail = (text) => onEvent({ kind: 'error', text, needsSetup: true });

  const sendStop = () => connectorRequest('/agent/stop', { runId }).catch(() => {});

  const done = (async () => {
    const link = await wakeConnector();
    if (stopped) return { stopped };
    if (link === 'off') {
      fail('Claude Code needs permission to use this browser. In Settings, turn on "Let Claude Code and Gemini CLI use this browser".');
      return { stopped };
    }
    if (link === 'other-browser') {
      onEvent({
        kind: 'error',
        text: 'Another browser on this computer is already connected to the connector, and only one can be driven at a time. Turn the switch off in that browser (Settings), then try again here.',
      });
      return { stopped };
    }
    if (link === 'unreachable') {
      fail(`The OpenAgent connector is not running on this computer. ${SERVICE_HELP}`);
      return { stopped };
    }

    let health;
    try {
      health = await connectorRequest('/agent/health', {});
    } catch {
      fail(`The OpenAgent connector stopped answering. ${SERVICE_HELP}`);
      return { stopped };
    }
    if (!health.service) {
      fail(`A connector is running, but not as a service, so it cannot start Claude Code for you. Close it, then: ${SERVICE_HELP}`);
      return { stopped };
    }
    if (!health.claude) {
      fail('Claude Code was not found on this computer. Install it and sign in, then restart the connector.');
      return { stopped };
    }

    if (stopped) return { stopped };

    let conversation;
    try {
      ({ runId } = await connectorRequest('/agent/start', { prompt, resume, fast, quick }));
      if (stopped) sendStop(); // pressed while it was being started
      if (context) registerRun(runId, context);
      let after = 0;
      for (;;) {
        await chrome.runtime.getPlatformInfo(); // keeps the worker awake during a long run
        const batch = await connectorRequest('/agent/events', { runId, after }, 30000);
        for (const event of batch.events) {
          if (event.kind === 'conversation') conversation = event.id;
          else onEvent(event);
        }
        after += batch.events.length;
        if (batch.done) break;
      }
    } catch (error) {
      if (!stopped) onEvent({ kind: 'error', text: `Lost the connector during the run: ${error?.message || error}` });
    } finally {
      if (runId) forgetRun(runId);
    }
    return { conversation, stopped };
  })();

  return {
    done,
    stop() {
      stopped = true;
      if (runId) sendStop();
    },
  };
}

/**
 * Gets Claude Code ready for a message that is about to come, so the message
 * is not kept waiting while it starts. Best effort: says nothing if it cannot.
 */
export async function warmClaudeCode({ resume, fast = false } = {}) {
  try {
    if ((await wakeConnector()) !== 'connected') return;
    await connectorRequest('/agent/warm', { resume, fast }, 5000);
  } catch {
    // the message itself will report what is wrong
  }
}
