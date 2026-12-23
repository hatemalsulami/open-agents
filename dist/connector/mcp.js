// The Model Context Protocol side of the connector, as a pure function: one
// JSON-RPC message in, at most one message out. No stdio and no network here,
// so it can be tested directly. connector/server.mjs supplies both.
const DEFAULT_PROTOCOL = '2025-06-18';
export const SERVER_INFO = { name: 'openagent', version: '1.0.0' };
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
function toContent(outcome) {
    const content = [{ type: 'text', text: outcome.text }];
    const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(outcome.imageDataUrl ?? '');
    if (match)
        content.push({ type: 'image', mimeType: match[1], data: match[2] });
    return content;
}
export function createMcpHandler(deps) {
    /** Returns the reply to send, or null for notifications. */
    return async function handle(message) {
        if (!isRecord(message)) {
            return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } };
        }
        const { id, method, params } = message;
        if (id === undefined || id === null)
            return null; // a notification: nothing to answer
        const reply = (result) => ({ jsonrpc: '2.0', id, result });
        try {
            switch (method) {
                case 'initialize':
                    return reply({
                        protocolVersion: typeof params?.protocolVersion === 'string' ? params.protocolVersion : DEFAULT_PROTOCOL,
                        capabilities: { tools: { listChanged: true } },
                        serverInfo: SERVER_INFO,
                        instructions: 'These tools drive the user\'s own Chrome through the OpenAgent extension, signed in as them. ' +
                            'OpenAgent lets the user build their own apps inside Chrome on top of the sites they are signed in to. So when the user asks you to create, build or make an "app", a page, a dashboard, a feed or a board from their sites, they mean an OpenAgent app: call list_adapters, then save_app. Never answer with code, files, a server or set-up steps for it. ' +
                            'When they want an existing site to look or behave differently every time they visit it, that is a boost: save_boost. ' +
                            'Call list_adapters first when the user wants a feed or list from a site: an adapter returns clean data with no page reading. ' +
                            'When a site has no adapter yet, open the page that shows the list and call suggest_adapter once: it returns a ready spec for save_adapter. ' +
                            'To record a walk through a site step by step: start_recording, do the walk, note_step on each screen, stop_recording. ' +
                            'A task done before may be a saved job: list_jobs, then run_job does it in one call. When the user asks to save or reuse a task you just did, save_job. ' +
                            'When an app needs an action on a site (like, save, reply) and no job exists, write_job makes one without doing the action, and dry_run_job checks it without pressing anything; do both before the app\'s button calls oa.act. ' +
                            'Otherwise navigate or open_tab, then read_page, then act. Ask the user before anything that posts, buys, sends or deletes.',
                    });
                case 'ping':
                    return reply({});
                case 'tools/list': {
                    const tools = await deps.listTools();
                    return reply({
                        tools: tools.map((tool) => ({
                            name: tool.name,
                            description: tool.description,
                            inputSchema: tool.input_schema,
                        })),
                    });
                }
                case 'tools/call': {
                    const name = typeof params?.name === 'string' ? params.name : '';
                    const input = isRecord(params?.arguments) ? params.arguments : {};
                    const outcome = await deps.callTool(name, input);
                    return reply({ content: toContent(outcome), isError: !outcome.ok });
                }
                default:
                    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
            }
        }
        catch (error) {
            // A failed tool is an answer the model can act on, not a protocol error.
            const text = error instanceof Error ? error.message : String(error);
            if (method === 'tools/call')
                return reply({ content: [{ type: 'text', text }], isError: true });
            return { jsonrpc: '2.0', id, error: { code: -32603, message: text } };
        }
    };
}
