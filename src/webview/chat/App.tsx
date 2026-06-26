import React, { useState, useEffect, useCallback, useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import './App.css';

interface Session {
  id: string;
  title?: string;
}

interface Part {
  type: string;
  text: string;
}

interface ChatMsg {
  id: string;
  role: string;
  parts: Part[];
  timestamp: number;
}

const vscodeApi = acquireVsCodeApi();

function PartView({ part }: { part: Part }) {
  if (part.type === 'reasoning') {
    return (
      <details className="thinking-block">
        <summary>🤔 Thinking</summary>
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{part.text}</ReactMarkdown>
      </details>
    );
  }

  if (part.type === 'text') {
    return <ReactMarkdown remarkPlugins={[remarkGfm]}>{part.text}</ReactMarkdown>;
  }

  return null;
}

function MessageView({ msg }: { msg: ChatMsg }) {
  const relevantParts = msg.parts.filter(
    (p) => p.type === 'text' || p.type === 'reasoning'
  );

  if (relevantParts.length === 0) return null;

  return (
    <div className={`message ${msg.role === 'user' ? 'user' : 'assistant'}`}>
      {relevantParts.map((part, i) => (
        <PartView key={i} part={part} />
      ))}
    </div>
  );
}

export function App() {
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(true);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const msgEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (event: MessageEvent) => {
      const msg = event.data;
      if (!msg?.type) return;

      switch (msg.type) {
        case 'chat:status':
          setConnected(!!msg.connected);
          setConnecting(false);
          break;

        case 'chat:sessions':
          setSessions(Array.isArray(msg.sessions) ? msg.sessions : []);
          break;

        case 'chat:sessionCreated':
          setCurrentSessionId(msg.sessionId);
          setMessages([]);
          break;

        case 'chat:messages': {
          const msgs: ChatMsg[] = Array.isArray(msg.messages)
            ? msg.messages.map((m: any, i: number) => ({
                id: m.id || `msg-${i}`,
                role: m.role || 'user',
                parts: Array.isArray(m.parts) ? m.parts : [{ type: 'text', text: m.text || '' }],
                timestamp: m.timestamp || Date.now(),
              }))
            : [];
          setMessages(msgs);
          break;
        }

        case 'chat:messageSent':
          setMessages((prev) => [
            ...prev,
            {
              id: `sent-${Date.now()}`,
              role: 'user',
              parts: [{ type: 'text', text: msg.text }],
              timestamp: Date.now(),
            },
          ]);
          break;

        case 'chat:reply':
          setSending(false);
          setMessages((prev) => [
            ...prev,
            {
              id: `reply-${Date.now()}`,
              role: 'assistant',
              parts: Array.isArray(msg.parts)
                ? msg.parts
                : [{ type: 'text', text: msg.text || '' }],
              timestamp: Date.now(),
            },
          ]);
          break;

        case 'chat:error':
          setSending(false);
          setMessages((prev) => [
            ...prev,
            {
              id: `err-${Date.now()}`,
              role: 'assistant',
              parts: [{ type: 'text', text: `❌ ${msg.message}` }],
              timestamp: Date.now(),
            },
          ]);
          break;
      }
    };

    window.addEventListener('message', handler);
    vscodeApi.postMessage({ type: 'chat:getStatus' });
    vscodeApi.postMessage({ type: 'chat:listSessions' });

    return () => window.removeEventListener('message', handler);
  }, []);

  useEffect(() => {
    msgEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleCreateSession = useCallback(() => {
    vscodeApi.postMessage({ type: 'chat:createSession' });
  }, []);

  const handleSelectSession = useCallback((id: string) => {
    setCurrentSessionId(id);
    vscodeApi.postMessage({ type: 'chat:selectSession', sessionId: id });
  }, []);

  const handleDeleteSession = useCallback((id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    vscodeApi.postMessage({ type: 'chat:deleteSession', sessionId: id });
  }, []);

  const handleSend = useCallback(() => {
    const text = inputText.trim();
    if (!text || sending) return;

    setSending(true);
    setInputText('');
    vscodeApi.postMessage({
      type: 'chat:sendMessage',
      sessionId: currentSessionId,
      text,
    });
  }, [inputText, sending, currentSessionId]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend]
  );

  const currentSession = sessions.find((s) => s.id === currentSessionId);

  return (
    <div className="app">
      <div className="header">
        <div className="header-top">
          <h2>
            <span
              className={`status-dot ${connecting ? 'connecting' : connected ? 'connected' : 'disconnected'}`}
              style={{ marginRight: 6, verticalAlign: 'middle' }}
            />
            OpenCode Chat
          </h2>
          <div className="header-actions">
            <button
              className="btn-icon"
              title="Refresh sessions"
              onClick={() => vscodeApi.postMessage({ type: 'chat:listSessions' })}
            >↻</button>
            <button className="btn-icon" title="New session" onClick={handleCreateSession}>+</button>
          </div>
        </div>
        {currentSession && (
          <div style={{ fontSize: 11, color: 'var(--vscode-descriptionForeground)' }}>
            {currentSession.title || currentSession.id.slice(0, 12)}
          </div>
        )}
      </div>

      {sessions.length > 0 && (
        <div className="session-bar">
          {sessions.map((s) => (
            <span
              key={s.id}
              className={`session-chip ${s.id === currentSessionId ? 'active' : ''}`}
              onClick={() => handleSelectSession(s.id)}
            >
              {s.title || s.id.slice(0, 8)}
              <span className="del" onClick={(e) => handleDeleteSession(s.id, e)}>×</span>
            </span>
          ))}
        </div>
      )}

      <div className="message-area">
        {messages.length === 0 && (
          <div className="empty-state">
            {!connected
              ? '⏳ Connecting to opencode serve...'
              : currentSessionId
                ? '💬 Start a conversation'
                : '➕ Create a new session to begin'}
          </div>
        )}

        {messages.map((m) => (
          <MessageView key={m.id} msg={m} />
        ))}
        <div ref={msgEndRef} />
      </div>

      <div className="input-area">
        <textarea
          value={inputText}
          onChange={(e) => setInputText(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={currentSessionId ? 'Type a message... (Enter to send)' : 'Create a session first'}
          disabled={!currentSessionId || sending}
          rows={1}
        />
        <button
          className="btn"
          onClick={handleSend}
          disabled={!inputText.trim() || !currentSessionId || sending}
        >{sending ? '...' : '→'}</button>
      </div>
    </div>
  );
}
