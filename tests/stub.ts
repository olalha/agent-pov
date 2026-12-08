// A local stand-in for the paid APIs (an LLM and ElevenLabs): listens on 127.0.0.1, port 0, records
// every request, answers from a handler. Nothing here reaches the network.
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export interface StubRequest { method: string; path: string; headers: http.IncomingHttpHeaders; body: any; at: number }
export type StubReply = { status?: number; json?: unknown; body?: Buffer | string; headers?: Record<string, string>; delayMs?: number };
export interface Stub { url: string; requests: StubRequest[]; close(): Promise<void> }

export async function startStub(handler: (r: StubRequest) => StubReply | Promise<StubReply>): Promise<Stub> {
  const requests: StubRequest[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', async () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body: any = raw; try { body = JSON.parse(raw); } catch { /* not JSON */ }
      const r: StubRequest = { method: req.method || '', path: req.url || '', headers: req.headers, body, at: Date.now() };
      requests.push(r);
      const reply = await handler(r);
      if (reply.delayMs) await new Promise(ok => setTimeout(ok, reply.delayMs));
      const payload = reply.json !== undefined ? JSON.stringify(reply.json) : reply.body ?? '';
      res.writeHead(reply.status ?? 200, { 'Content-Type': reply.json !== undefined ? 'application/json' : 'application/octet-stream', ...reply.headers });
      res.end(payload);
    });
  });
  await new Promise<void>(ok => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, requests, close: () => new Promise<void>(ok => { server.closeAllConnections(); server.close(() => ok()); }) };
}

/** An OpenAI-style chat completion reply (OpenRouter adds usage.cost). */
export const chatReply = (content: string, usage: Record<string, unknown> = { prompt_tokens: 1000, completion_tokens: 50, cost: 0.0002 }) => ({ json: { model: 'stub', choices: [{ message: { content }, finish_reason: 'stop' }], usage } });
