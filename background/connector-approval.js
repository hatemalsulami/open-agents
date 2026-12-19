// Approval for tool calls that arrive through the connector (Claude Code,
// Gemini CLI), so they are paused the same way the built-in agent's are when
// the user chose "Ask me before every action". No chrome.* here: the service
// worker supplies the panel, and tests supply fakes.

export const DECLINED = 'The user declined this action. Ask them how to proceed, or try a different approach.';
export const NO_PANEL =
  'The user has chosen to approve every action, and the OpenAgent side panel is closed, so nobody could be asked. ' +
  'Ask the user to open the OpenAgent side panel, then try again.';
export const TIMED_OUT = 'The user did not answer the approval request in time. Ask them whether to go on.';

/**
 * @param {object} deps
 * @param {() => Promise<string>} deps.approvalMode  'ask' or 'auto'
 * @param {() => boolean} deps.panelOpen
 * @param {(call: {name: string, input: object}) => {answer: Promise<boolean>, close: () => void}} deps.ask
 * @param {number} [deps.waitMs] how long one call may wait, counted from when it arrived
 * @returns {(call: {name: string, input: object}) => Promise<true | string>} true, or why not
 */
export function createConnectorGate({ approvalMode, panelOpen, ask, waitMs = 100_000 }) {
  // One question at a time: an agent app may send several calls together.
  let turn = Promise.resolve();

  return function gate(call) {
    const arrived = Date.now();
    const verdict = turn.then(async () => {
      if ((await approvalMode()) !== 'ask') return true;
      if (!panelOpen()) return NO_PANEL;
      const left = waitMs - (Date.now() - arrived);
      if (left <= 0) return TIMED_OUT;

      const question = ask(call);
      let timer;
      const answer = await Promise.race([
        question.answer,
        new Promise((resolve) => {
          timer = setTimeout(() => resolve('timeout'), left);
        }),
      ]);
      clearTimeout(timer);
      question.close();
      if (answer === 'timeout') return TIMED_OUT;
      return answer === true ? true : DECLINED;
    });
    turn = verdict.catch(() => {});
    return verdict;
  };
}
