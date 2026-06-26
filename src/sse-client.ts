import { get } from 'http';
import { append } from './log';

type SSECallback = (event: string, properties: Record<string, unknown>) => void;

let connection: { destroy: () => void } | null = null;
let reconnectTimer: NodeJS.Timeout | null = null;
const listeners = new Set<SSECallback>();

export function connectSSE(baseUrl: string): void {
  if (connection) return;

  const url = `${baseUrl.replace(/\/$/, '')}/event`;
  append('SSE', `Connecting: ${url}`);

  const req = get(url, (res) => {
    let buffer = '';

    res.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      const parts = buffer.split('\n\n');
      buffer = parts.pop() || '';

      for (const block of parts) {
        if (!block.trim()) continue;
        const lines = block.split('\n');
        const dataLines: string[] = [];

        for (const line of lines) {
          if (line.startsWith('data: ')) {
            dataLines.push(line.slice(6));
          }
        }

        if (dataLines.length === 0) continue;
        const raw = dataLines.join('');

        try {
          const parsed = JSON.parse(raw);
          const props = parsed.properties || {};
          const eventType = parsed.type || 'unknown';
          for (const cb of listeners) {
            cb(eventType, props);
          }
        } catch (err) {
          append('SSE', `Parse error: ${raw.slice(0, 80)}`);
        }
      }
    });

    res.on('end', () => {
      append('SSE', 'Connection closed, reconnecting in 3s');
      connection = null;
      reconnectTimer = setTimeout(() => connectSSE(baseUrl), 3000);
    });

    res.on('error', (err) => {
      append('SSE', `Stream error: ${err.message}`);
    });
  });

  req.on('error', (err) => {
    append('SSE', `Connect error: ${err.message}, retry in 5s`);
    connection = null;
    reconnectTimer = setTimeout(() => connectSSE(baseUrl), 5000);
  });

  connection = { destroy: () => req.destroy() };
}

export function addSSEListener(cb: SSECallback): () => void {
  listeners.add(cb);
  return () => { listeners.delete(cb); };
}

export function disconnectSSE(): void {
  if (reconnectTimer) clearTimeout(reconnectTimer);
  if (connection) connection.destroy();
  connection = null;
  listeners.clear();
}
