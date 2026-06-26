import { append } from '../log';
import { ApiResult } from './types';

function buildUrl(baseUrl: string, path: string, params?: Record<string, string>): string {
  let resolved = path;
  const queryParts: string[] = [];

  if (params) {
    for (const [key, value] of Object.entries(params)) {
      if (!value) continue;
      const placeholder = `:${key}`;
      if (resolved.includes(placeholder)) {
        resolved = resolved.replace(placeholder, encodeURIComponent(value));
      } else {
        queryParts.push(`${encodeURIComponent(key)}=${encodeURIComponent(value)}`);
      }
    }
  }

  if (queryParts.length > 0) {
    resolved += (resolved.includes('?') ? '&' : '?') + queryParts.join('&');
  }

  return `${baseUrl.replace(/\/$/, '')}${resolved}`;
}

export async function apiRequest(
  serverUrl: string,
  method: string,
  path: string,
  body?: unknown,
  params?: Record<string, string>
): Promise<ApiResult> {
  const url = buildUrl(serverUrl, path, params);
  const start = Date.now();

  append('→', `${method} ${url}`);
  if (body && typeof body === 'object') {
    append('→ Body', JSON.stringify(body, null, 2));
  }

  const options: RequestInit = {
    method,
    headers: { 'Content-Type': 'application/json' },
  };

  if (body && method !== 'GET' && method !== 'DELETE') {
    options.body = JSON.stringify(body);
  }

  try {
    const response = await fetch(url, options);
    const duration = Date.now() - start;
    let data: unknown;
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      data = await response.json();
    } else {
      data = await response.text();
    }

    append('←', `${response.status} ${response.statusText} (${duration}ms)`);
    append('← Body', typeof data === 'string' ? data : JSON.stringify(data, null, 2));

    return {
      status: response.status,
      statusText: response.statusText,
      data,
      duration,
    };
  } catch (err: unknown) {
    const duration = Date.now() - start;
    const msg = err instanceof Error ? err.message : String(err);
    append('✗', `Error: ${msg} (${duration}ms)`);
    throw err;
  }
}
