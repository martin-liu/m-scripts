// Scripted, in-process provider for the isolated Pi Web and Zellij smokes. No requests or API credentials.
import { appendFileSync, existsSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { type AssistantMessage, type Message, type ToolCall, createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import sessionSupervisor from '../../shell/config/pi/extensions/session-supervisor.ts';
import { registerStreams } from '../../shell/config/pi/extensions/streams.ts';

type Step = string | ToolCall[] | { hold: string; then: ToolCall[] };
const tool = (name: string, args: ToolCall['arguments'] = {}): ToolCall => ({ type: 'toolCall', id: randomUUID(), name, arguments: args });
const textOf = (m?: Message) => !m || !('content' in m) ? '' : typeof m.content === 'string' ? m.content : m.content.map(x => 'text' in x ? x.text : '').join('\n');
const send = (stream: string, work: string) => tool('stream_send', { stream, action: { type: 'send', prompt: work,
  contract: { goal: 'Compare ideas', deliverable: `Result ${stream}`, scope: `${stream} only`, accept: ['proof'] } } });

/** Decides only from the provider-facing conversation, like a model would. */
function step(messages: Message[], other: string): Step {
  const start = messages.findLastIndex(m => m.role === 'user' && !/^\[Stream (?:project|card #\d+)\]/.test(textOf(m)));
  const text = textOf(messages[start]), results = messages.slice(start + 1).filter(m => m.role === 'toolResult').map(textOf);
  const n = results.length, stream = /^\[PM → (\w+) · /.exec(text)?.[1];
  if (stream) {
    const file = /Stream file: (.+?\.md)\. Read/.exec(text)![1];
    if (n === 0) return [tool('bash', { command: `printf '\\nUpdated by %s in %s\\n' ${stream} "$PWD" >> '${file}'` })];
    if (n === 1) { const done = [tool('stream_checkpoint', { done: [1], evidence: ['proof'] })]; return text.endsWith('HOLD') ? { hold: stream, then: done } : done; }
    return `${stream} finished.\n\nSTATUS:DONE`;
  }
  if (text.startsWith('[Stream updates]')) {
    const ready = [...text.matchAll(/^(\w+): idle \(#\d+\) · new result (\d+)/gm)].map(m => ({ stream: m[1], result: Number(m[2]) }));
    if (n === 0 && ready.length) return ready.map(r => tool('stream_result', r));
    if (n === ready.length && n) return ready.map(r => tool('stream_checkpoint', { result: r.result, action: 'accept', basis: 'Read the proof', conclusion: `${r.stream} works.` }));
  }
  if (text.includes('Compare ideas')) {
    if (n === 0) return ['W1', 'W2', 'W3'].map((w, i) => tool('stream', { action: 'open', title: `Idea ${i + 1}`, ask: `Compare idea ${i + 1}.`, deliverable: `Result ${w}`, ...(w === 'W2' ? { folder: other } : {}) }));
    if (n === 3) return [send('W1', 'Try it.'), send('W2', 'Try it.'), send('W3', 'Try it. HOLD')];
  }
  if (text.includes('Continue') && n < 2) return n ? [send('W3', 'Finish the interrupted run.')] : [tool('stream_status')];
  if (text.includes('More on W1') && !n) return [send('W1', 'One more case.')];
  const old = /Take over (\S+)/.exec(text)?.[1];
  if (old && !n) return [tool('stream', { action: 'open', title: 'Earlier work', ask: 'Take over the earlier work.', deliverable: 'Result W4', session: old })];
  if (old && n === 1 && /W4 opened/.test(results[0])) return [send('W4', 'Finish the earlier work.')];
  const project = messages.map(textOf).findLast(t => t.startsWith('[Stream project]')) ?? '';
  return /unresolved: |no running contract/.test(project) ? 'Streams are running.' : 'All done.\n\nSTATUS:DONE';
}

export default function (pi: ExtensionAPI) {
  const root = process.env.STREAM_SMOKE_ROOT;
  if (!root || process.env.PI_OFFLINE !== '1') throw Error('Use the isolated stream smoke harness');
  sessionSupervisor({ ...pi, exec: undefined } as unknown as ExtensionAPI); // Never play sounds or message a Zellij plugin.
  // The product resolves this the same way; a missing classifier would silently disable outage recovery.
  import('@earendil-works/pi-ai').then(m => appendFileSync(`${root}/classifier`, String(m.isRetryableAssistantError({ stopReason: 'error', errorMessage: '503' } as any))), () => {});
  registerStreams(pi, { confirmMs: 3000, retireMs: 3000, scanMs: 500, batchMs: 1000 });
  pi.registerProvider('stream-smoke', {
    api: 'stream-smoke-stream', baseUrl: 'offline:stream-smoke', apiKey: 'offline-placeholder',
    models: [{ type: 'chat', id: 'scripted', name: 'Stream smoke', reasoning: false, input: ['text', 'image'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 65536, maxTokens: 2048 }],
    streamSimple(model, context, options) {
      const stream = createAssistantMessageEventStream(), next = step(context.messages, `${root}/other`);
      const last = context.messages.at(-1);
      appendFileSync(`${root}/calls.jsonl`, `${JSON.stringify({ pid: process.pid, role: last?.role, text: textOf(last).slice(-600), next })}\n`);
      const msg: AssistantMessage = { role: 'assistant', api: model.api, provider: model.provider, model: model.id,
        timestamp: Date.now(), stopReason: 'pending', content: [], usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0,
          totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } };
      void (async () => {
        stream.push({ type: 'start', partial: msg });
        const hold = typeof next === 'object' && 'hold' in next ? next.hold : '';
        while (hold && !options?.signal?.aborted && !existsSync(`${root}/release-${hold}`)) await new Promise(r => setTimeout(r, 50));
        if (options?.signal?.aborted) {
          Object.assign(msg, { stopReason: 'aborted', errorMessage: 'Smoke turn interrupted' });
          stream.push({ type: 'error', reason: 'aborted', error: msg });
        } else {
          if (typeof next === 'string') {
            msg.content.push({ type: 'text', text: next });
            stream.push({ type: 'text_start', contentIndex: 0, partial: msg });
            stream.push({ type: 'text_delta', contentIndex: 0, delta: next, partial: msg });
            stream.push({ type: 'text_end', contentIndex: 0, content: next, partial: msg });
          } else for (const [contentIndex, toolCall] of ('hold' in next ? next.then : next).entries()) {
            msg.content.push(toolCall);
            stream.push({ type: 'toolcall_start', contentIndex, partial: msg });
            stream.push({ type: 'toolcall_end', contentIndex, toolCall, partial: msg });
          }
          msg.stopReason = typeof next === 'string' ? 'stop' : 'toolUse';
          stream.push({ type: 'done', reason: msg.stopReason, message: msg });
        }
        stream.end();
      })();
      return stream;
    },
  });
}
