import React, { useState, useEffect } from 'react';
import { EndpointItem } from '../../api/types';
import { useApi } from '../hooks/useApi';

interface Props {
  endpoint: EndpointItem;
  serverUrl: string;
}

export function RequestPanel({ endpoint, serverUrl }: Props) {
  const { isLoading, result, error, send } = useApi();
  const [params, setParams] = useState<Record<string, string>>({});
  const [bodyText, setBodyText] = useState('');

  useEffect(() => {
    setParams({});
    setBodyText('');
  }, [endpoint]);

  const handleSend = () => {
    let parsedBody: unknown = undefined;
    if (endpoint.hasBody && bodyText.trim()) {
      try {
        parsedBody = JSON.parse(bodyText);
      } catch {
        parsedBody = bodyText;
      }
    }
    send(serverUrl, endpoint.method, endpoint.path, parsedBody, params);
  };

  const resolvedPath = endpoint.params
    ? endpoint.params.reduce(
        (p, param) => p.replace(`:${param.name}`, params[param.name] || `:${param.name}`),
        endpoint.path
      )
    : endpoint.path;

  return (
    <div className="request-panel">
      <h3 className="request-title">
        <span className={`method-badge method-${endpoint.method.toLowerCase()}`}>{endpoint.method}</span>
        {' '}{resolvedPath}
      </h3>

      {endpoint.params && endpoint.params.length > 0 && (
        <div className="param-section">
          <label className="section-label">Parameters</label>
          {endpoint.params.map((param) => (
            <div key={param.name} className="param-row">
              <span className="param-name">{param.name}{param.required ? ' *' : ''}</span>
              <input
                className="vs-input"
                type="text"
                placeholder={param.placeholder || `:${param.name}`}
                value={params[param.name] || ''}
                onChange={(e) => setParams({ ...params, [param.name]: e.target.value })}
              />
            </div>
          ))}
        </div>
      )}

      {endpoint.hasBody && (
        <div className="body-section">
          <label className="section-label">Request Body (JSON)</label>
          <textarea
            className="vs-textarea"
            rows={6}
            value={bodyText}
            onChange={(e) => setBodyText(e.target.value)}
            placeholder='{"key": "value"}'
          />
        </div>
      )}

      <button className="vs-button" onClick={handleSend} disabled={isLoading}>
        {isLoading ? '⏳ Sending...' : '▶ Send'}
      </button>

      {error && (
        <div className="error-box">
          <strong>Error:</strong> {error}
        </div>
      )}

      {result && (
        <div className="response-section">
          <div className="response-header">
            <span className={`status-badge status-${Math.floor(result.status / 100)}xx`}>
              {result.status} {result.statusText}
            </span>
            <span className="duration">{result.duration}ms</span>
          </div>
          <pre className="response-body">
            {typeof result.data === 'string'
              ? result.data
              : JSON.stringify(result.data, null, 2)}
          </pre>
        </div>
      )}
    </div>
  );
}
