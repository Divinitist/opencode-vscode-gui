import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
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
  done?: boolean;
  aborted?: boolean;
  model?: string;
  provider?: string;
  stats?: { tokensIn?: number; tokensOut?: number; cost?: number };
}

interface ProviderInfo {
  id: string;
  name?: string;
  models?: { id: string; name?: string }[];
}

const vscodeApi = acquireVsCodeApi();

function PartView({ part, showCursor }: { part: Part; showCursor?: boolean }) {
  if (part.type === 'reasoning') {
    return (
      <details className="thinking-block">
        <summary>🤔 Thinking</summary>
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{part.text}</ReactMarkdown>
        {showCursor && <span className="streaming-cursor" />}
      </details>
    );
  }
  if (part.type === 'text') {
    return (
      <>
        <ReactMarkdown remarkPlugins={[remarkGfm]}>{part.text}</ReactMarkdown>
        {showCursor && <span className="streaming-cursor" />}
      </>
    );
  }
  return null;
}

function MessageView({ msg, thinkingVisible }: { msg: ChatMsg; thinkingVisible: boolean }) {
  const isStreaming = !msg.done && msg.role === 'assistant';
  const relevant = msg.parts.filter((p) => p.type === 'text' || (p.type === 'reasoning' && thinkingVisible));
  if (relevant.length === 0 && !isStreaming && !msg.aborted) return null;

  return (
    <div className={`message ${msg.role === 'user' ? 'user' : 'assistant'} ${isStreaming ? 'streaming' : ''}`}>
      {msg.aborted
        ? <div className="aborted-label">⏹ Response stopped</div>
        : relevant.map((part, i) => <PartView key={i} part={part} showCursor={isStreaming && i === relevant.length - 1} />)
      }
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
  const [cmdOpen, setCmdOpen] = useState(false);
  const [cmdIdx, setCmdIdx] = useState(0);
  const [thinkingVisible, setThinkingVisible] = useState(true);
  const [providers, setProviders] = useState<ProviderInfo[]>([]);
  const [defaultModels, setDefaultModels] = useState<Record<string, string>>({});
  const [agents, setAgents] = useState<{ id: string; name?: string }[]>([]);
  const [selectedAgent, setSelectedAgent_] = useState(() => (vscodeApi.getState() as any)?.agent || 'default');
  const [selectedProvider, setSelectedProvider_] = useState(() => (vscodeApi.getState() as any)?.provider || '');
  const [selectedModel, setSelectedModel_] = useState(() => (vscodeApi.getState() as any)?.model || '');
  const [sessionTokenInfo, setSessionTokenInfo] = useState<string>('');
  const saveState = (patch: Record<string, string>) => vscodeApi.setState({ ...(vscodeApi.getState() as Record<string, string> || {}), ...patch });
  const setSelectedAgent = (v: string) => { setSelectedAgent_(v); saveState({ agent: v }); };
  const setSelectedProvider = (v: string) => { setSelectedProvider_(v); saveState({ provider: v }); };
  const setSelectedModel = (v: string) => { setSelectedModel_(v); saveState({ model: v }); };
  const msgEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const cmdPopupRef = useRef<HTMLDivElement>(null);
  const abortedRef = useRef(false);

  const slashCommands = useMemo(() => [
    { name: 'help', desc: 'Show help information' },
    { name: 'new', desc: 'Start a new session (alias: /clear)' },
    { name: 'clear', desc: 'Start a new session' },
    { name: 'thinking', desc: 'Toggle thinking block visibility' },
    { name: 'sessions', desc: 'List and switch sessions' },
    { name: 'undo', desc: 'Undo last message' },
    { name: 'redo', desc: 'Redo last undone message' },
    { name: 'init', desc: 'Initialize project AGENTS.md' },
    { name: 'connect', desc: 'Add a provider' },
    { name: 'export', desc: 'Export conversation' },
  ], []);

  const filteredCommands = useMemo(() => {
    if (!inputText.startsWith('/')) return [];
    const query = inputText.slice(1).toLowerCase();
    return slashCommands.filter((c) => c.name.startsWith(query));
  }, [inputText, slashCommands]);

  useEffect(() => {
    const handler = (event: MessageEvent) => {
      const msg = event.data;
      if (!msg?.type) return;

      switch (msg.type) {
        case 'chat:status':
          setConnected(!!msg.connected);
          setConnecting(false);
          if (msg.connected) {
            vscodeApi.postMessage({ type: 'chat:listSessions' });
            vscodeApi.postMessage({ type: 'chat:getConfig' });
            vscodeApi.postMessage({ type: 'chat:getAgents' });
          }
          break;

        case 'chat:sessions':
          setSessions(Array.isArray(msg.sessions) ? msg.sessions : []);
          break;

        case 'chat:config': {
          const cfg = msg.config as any;
          if (cfg?.providers) setProviders(cfg.providers);
          if (cfg?.default) setDefaultModels(cfg.default);
          break;
        }

        case 'chat:agents': {
          const ags = Array.isArray(msg.agents) ? msg.agents : [];
          setAgents(ags);
          if (ags.length > 0 && !(vscodeApi.getState() as any)?.agent) setSelectedAgent(ags[0].id);
          break;
        }

        case 'chat:sessionInfo': {
          const p = msg.properties as Record<string, unknown> | undefined;
          if (p) {
            const parts: string[] = [];
            if (p.model) parts.push(String(p.model));
            if (p.agent) parts.push(`agent:${p.agent}`);
            const ti = p.tokensIn ?? p.tokens_input ?? p.input_tokens ?? p.promptTokens;
            const to = p.tokensOut ?? p.tokens_output ?? p.output_tokens ?? p.completionTokens;
            if (ti != null || to != null) {
              parts.push(`tokens:${ti ?? '?'}→${to ?? '?'}`);
            }
            if (parts.length > 0) setSessionTokenInfo(parts.join(' · '));
          }
          break;
        }

        case 'chat:sessionCreated':
          setCurrentSessionId(msg.sessionId);
          setMessages([]);
          break;

        case 'chat:messages': {
          const msgs: ChatMsg[] = Array.isArray(msg.messages)
            ? msg.messages.map((m: any) => ({
                id: m.id || '',
                role: m.role || 'user',
                parts: Array.isArray(m.parts) ? m.parts : [],
                timestamp: m.timestamp || Date.now(),
                done: true,
                model: m.model,
                provider: m.provider,
                stats: m.stats,
              }))
            : [];
          setMessages(msgs);
          break;
        }

        case 'chat:messageSent':
          abortedRef.current = false;
          setSending(true);
          setMessages((prev) => [
            ...prev,
            {
              id: `sent-${Date.now()}`,
              role: 'user',
              parts: [{ type: 'text', text: msg.text }],
              timestamp: Date.now(),
              done: true,
            },
          ]);
          break;

        // ── SSE streaming ──────────────────────
        case 'chat:streamUpdate': {
          const streamId = msg.messageId || `stream-${Date.now()}`;
          setMessages((prev) => {
            const existing = prev.find((m) => m.id === streamId);
            if (existing) {
              if (existing.done) return prev;
              return prev.map((m) =>
                m.id === streamId
                  ? { ...m, parts: msg.parts || [], done: !!msg.done }
                  : m
              );
            }
            // Don't create new messages after abort
            if (abortedRef.current) return prev;
            return [
              ...prev,
              {
                id: streamId,
                role: 'assistant',
                parts: msg.parts || [],
                timestamp: Date.now(),
                done: !!msg.done,
              },
            ];
          });
          if (msg.done) setSending(false);
          break;
        }

        case 'chat:sessionStatus':
          if (!msg.busy) setSending(false);
          break;

        case 'chat:removeMessage':
          setMessages((prev) => prev.filter((m) => m.id !== msg.messageId));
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
              done: true,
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

  // Auto-resize textarea on mount and when sending clears it
  useEffect(() => {
    const ta = textareaRef.current;
    if (ta) {
      ta.style.height = 'auto';
      ta.style.height = Math.min(ta.scrollHeight, 120) + 'px';
      ta.focus();
    }
  }, [inputText]);

  // Scroll active command into view when navigating with keyboard
  useEffect(() => {
    const popup = cmdPopupRef.current;
    if (!popup) return;
    const active = popup.querySelector('.cmd-item.active');
    if (active) {
      active.scrollIntoView({ block: 'nearest' });
    }
  }, [cmdIdx, cmdOpen]);

  const handleCreateSession = useCallback(() => {
    vscodeApi.postMessage({ type: 'chat:createSession' });
  }, []);

  const handleSelectSession = useCallback((id: string) => {
    setCurrentSessionId(id);
    setMessages([]);
    vscodeApi.postMessage({ type: 'chat:selectSession', sessionId: id });
  }, []);

  const handleDeleteSession = useCallback((id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    vscodeApi.postMessage({ type: 'chat:deleteSession', sessionId: id });
  }, []);

  const execSlash = useCallback((cmd: string) => {
    setInputText('');
    setCmdOpen(false);
    switch (cmd) {
      case 'new':
      case 'clear':
        vscodeApi.postMessage({ type: 'chat:createSession' });
        break;
      case 'thinking':
        setThinkingVisible((prev) => !prev);
        break;
      case 'sessions':
        vscodeApi.postMessage({ type: 'chat:listSessions' });
        break;
      case 'help':
        setMessages((prev) => [
          ...prev,
          {
            id: `help-${Date.now()}`,
            role: 'assistant',
            parts: [{
              type: 'text',
              text: `**Commands**\n\n`
                + slashCommands.map((c) => `- \`/${c.name}\` — ${c.desc}`).join('\n')
                + `\n\nPress \`/\` in the input to see available commands.`,
            }],
            timestamp: Date.now(),
            done: true,
          },
        ]);
        break;
      case 'init':
        setMessages((prev) => [
          ...prev,
          {
            id: `info-${Date.now()}`,
            role: 'assistant',
            parts: [{ type: 'text', text: 'Run \`/init\` in the TUI to set up AGENTS.md. This feature is not available in the chat panel yet.' }],
            timestamp: Date.now(),
            done: true,
          },
        ]);
        break;
      case 'connect':
        setMessages((prev) => [
          ...prev,
          {
            id: `info-${Date.now()}`,
            role: 'assistant',
            parts: [{ type: 'text', text: 'Run \`/connect\` in the TUI or visit https://opencode.ai/auth to add a provider.' }],
            timestamp: Date.now(),
            done: true,
          },
        ]);
        break;
      case 'undo':
        vscodeApi.postMessage({ type: 'chat:revertMessage', sessionId: currentSessionId });
        break;
      case 'redo':
        vscodeApi.postMessage({ type: 'chat:unrevertMessage', sessionId: currentSessionId });
        break;
      case 'export':
        vscodeApi.postMessage({ type: 'chat:exportSession', sessionId: currentSessionId });
        break;
      default:
        setMessages((prev) => [
          ...prev,
          {
            id: `cmd-${Date.now()}`,
            role: 'assistant',
            parts: [{ type: 'text', text: `Unknown command: \`/${cmd}\`. Type \`/help\` for available commands.` }],
            timestamp: Date.now(),
            done: true,
          },
        ]);
    }
  }, [currentSessionId, slashCommands]);

  const handleSend = useCallback(() => {
    const text = inputText.trim();
    if (!text || sending) return;

    // Slash command
    if (text.startsWith('/') && filteredCommands.length > 0) {
      execSlash(filteredCommands[cmdIdx]?.name || text.slice(1));
      return;
    }

    setSending(true);
    setInputText('');
    vscodeApi.postMessage({
      type: 'chat:sendMessage',
      sessionId: currentSessionId,
      text,
      agent: selectedAgent,
      model: selectedModel || undefined,
      provider: selectedProvider || undefined,
    });
  }, [inputText, sending, currentSessionId, filteredCommands, cmdIdx, execSlash, selectedAgent, selectedModel, selectedProvider]);

  const handleAbort = useCallback(() => {
    vscodeApi.postMessage({ type: 'chat:abort', sessionId: currentSessionId });
    abortedRef.current = true;
    setSending(false);
    setMessages((prev) =>
      prev.map((m) =>
        m.role === 'assistant' && !m.done
          ? { ...m, done: true, parts: [], aborted: true }
          : m
      )
    );
  }, [currentSessionId]);

  const handleInputChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setInputText(val);
    // Auto-resize
    const ta = e.target;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 120) + 'px';
    // Slash command popup
    if (val.startsWith('/')) {
      setCmdOpen(true);
      setCmdIdx(0);
    } else {
      setCmdOpen(false);
    }
  }, []);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (cmdOpen && filteredCommands.length > 0) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setCmdIdx((prev) => (prev + 1) % filteredCommands.length);
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setCmdIdx((prev) => (prev - 1 + filteredCommands.length) % filteredCommands.length);
          return;
        }
        if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
          e.preventDefault();
          execSlash(filteredCommands[cmdIdx].name);
          return;
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          setCmdOpen(false);
          return;
        }
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSend();
      }
    },
    [handleSend, cmdOpen, filteredCommands, cmdIdx, execSlash]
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
            <button className="btn-icon" title="Refresh" onClick={() => vscodeApi.postMessage({ type: 'chat:listSessions' })}>↻</button>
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

      <div className="chat-controls">
        <div className="ctrl-group">
          <button
            className={`ctrl-btn ${selectedAgent === 'default' ? 'active' : ''}`}
            onClick={() => setSelectedAgent('default')}
            title="Build mode - makes changes"
          >Build</button>
          <button
            className={`ctrl-btn ${selectedAgent !== 'default' ? 'active' : ''}`}
            onClick={() => setSelectedAgent(agents.find((a) => a.id !== 'default')?.id || 'plan')}
            title="Plan mode - proposes changes"
          >Plan</button>
        </div>
        <div className="ctrl-group ctrl-model">
          <select
            className="ctrl-select"
            value={selectedProvider}
            onChange={(e) => { setSelectedProvider(e.target.value); setSelectedModel(''); }}
          >
            <option value="">Provider</option>
            {providers.map((p) => (
              <option key={p.id} value={p.id}>{p.name || p.id}</option>
            ))}
          </select>
          {selectedProvider && (
            <select
              className="ctrl-select"
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
            >
              <option value="">Model</option>
              {(() => {
                const p = providers.find((p) => p.id === selectedProvider);
                if (!p?.models) return null;
                const items = Array.isArray(p.models) ? p.models : Object.values(p.models);
                return items.map((m: any) => (
                  <option key={m.id || m} value={m.id || m}>{m.name || m.id || m}</option>
                ));
              })()}
            </select>
          )}
        </div>
        <div className="ctrl-token-info">{sessionTokenInfo || '\u00A0'}</div>
      </div>

      {currentSessionId ? (
        <div className="message-area">
          {messages.length === 0 && (
            <div className="empty-state">
              {!connected
                ? '⏳ Connecting to opencode serve...'
                : '💬 Start a conversation'}
            </div>
          )}

          {messages.map((m) => (
            <MessageView key={m.id} msg={m} thinkingVisible={thinkingVisible} />
          ))}
          <div ref={msgEndRef} />
        </div>
      ) : (
        <div className="message-area">
          <div className="empty-state">➕ Create a new session to begin</div>
        </div>
      )}

      {currentSessionId && (
        <div className="input-area" style={{ position: 'relative' }}>
        {cmdOpen && filteredCommands.length > 0 && (
          <div className="cmd-popup" ref={cmdPopupRef}>
            {filteredCommands.map((c, i) => (
              <div
                key={c.name}
                className={`cmd-item ${i === cmdIdx ? 'active' : ''}`}
                onMouseDown={(e) => { e.preventDefault(); execSlash(c.name); }}
              >
                <span className="cmd-name">/{c.name}</span>
                <span className="cmd-desc">{c.desc}</span>
              </div>
            ))}
          </div>
        )}
        <textarea
          ref={textareaRef}
          value={inputText}
          onChange={handleInputChange}
          onKeyDown={handleKeyDown}
          placeholder={currentSessionId ? 'Type a message... (Enter to send)' : 'Create a session first'}
          disabled={!currentSessionId || sending}
        />
        {sending ? (
          <button className="btn btn-abort" onClick={handleAbort}>■</button>
        ) : (
          <button className="btn" onClick={handleSend} disabled={!inputText.trim() || !currentSessionId}>→</button>
        )}
      </div>
      )}
    </div>
  );
}
