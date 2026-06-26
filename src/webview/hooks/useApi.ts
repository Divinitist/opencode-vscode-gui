import { useState, useCallback } from 'react';

export interface ApiResult {
  status: number;
  statusText: string;
  data: unknown;
  duration: number;
}

const vscodeApi = acquireVsCodeApi();

export function useApi() {
  const [isLoading, setIsLoading] = useState(false);
  const [result, setResult] = useState<ApiResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = useCallback(
    (serverUrl: string, method: string, path: string, body?: unknown, params?: Record<string, string>) => {
      setIsLoading(true);
      setResult(null);
      setError(null);

      const requestId = String(Date.now()) + String(Math.random()).slice(2, 8);

      const handler = (event: MessageEvent) => {
        const msg = event.data;
        if (msg?.type === 'apiResponse' && msg.requestId === requestId) {
          window.removeEventListener('message', handler);
          setIsLoading(false);
          if (msg.status === 0) {
            setError(String(msg.data?.error || 'Unknown error'));
          } else {
            setResult({
              status: msg.status,
              statusText: msg.statusText,
              data: msg.data,
              duration: msg.duration,
            });
          }
        }
      };

      window.addEventListener('message', handler);

      try {
        vscodeApi.postMessage({
          type: 'apiRequest',
          requestId,
          serverUrl,
          method,
          path,
          body,
          params,
        });
      } catch (err) {
        window.removeEventListener('message', handler);
        setIsLoading(false);
        setError(String(err));
      }
    },
    []
  );

  return { isLoading, result, error, send };
}
