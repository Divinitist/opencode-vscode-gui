import * as vscode from 'vscode';
import * as fs from 'fs';
import { apiRequest } from './api/client';
import { getServeUrl } from './serve';
import { connectSSE, addSSEListener } from './sse-client';
import { append } from './log';

interface PartAccum {
  type: string;
  text: string;
}

interface StreamState {
  sessionID: string;
  parts: Map<string, PartAccum>;  // partID -> accum
  done: boolean;
  timeout: NodeJS.Timeout | null;
}

const streams = new Map<string, StreamState>();

function partToPlain(p: PartAccum): { type: string; text: string } {
  return { type: p.type, text: p.text };
}

const messageRoles = new Map<string, string>();

export class ChatPanel implements vscode.WebviewViewProvider {
  private _view?: vscode.WebviewView;
  private _sseCleanup: (() => void) | null = null;
  private _urlRetryTimer: NodeJS.Timeout | null = null;
  private _abortedSessions = new Set<string>();

  constructor(private context: vscode.ExtensionContext) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this._view = webviewView;
    const webview = webviewView.webview;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist')],
    };

    webview.html = this._getHtml(webview);

    // Forward SSE events to webview
    this._sseCleanup = addSSEListener((eventType, props) => {
      this._handleSSEEvent(webview, eventType, props);
    });

    // Ensure SSE connection if URL is already known
    const url = getServeUrl();
    if (url) {
      connectSSE(url);
    } else {
      // Retry until URL becomes available
      this._urlRetryTimer = setInterval(() => {
        const u = getServeUrl();
        if (u) {
          connectSSE(u);
          this._sendStatus(webview);
          this._listSessions(webview);
          if (this._urlRetryTimer) {
            clearInterval(this._urlRetryTimer);
            this._urlRetryTimer = null;
          }
        }
      }, 2000);
    }

    webview.onDidReceiveMessage(async (message) => {
      switch (message.type) {
        case 'chat:getStatus':
          this._sendStatus(webview);
          break;
        case 'chat:listSessions':
          await this._listSessions(webview);
          break;
        case 'chat:createSession':
          await this._createSession(webview);
          break;
        case 'chat:selectSession':
          if (message.sessionId) {
            await this._getMessages(webview, message.sessionId);
          }
          break;
        case 'chat:sendMessage':
          if (!message.sessionId || !message.text) break;
          await this._sendMessage(webview, message.sessionId, message.text, message.model, message.provider, message.agent);
          break;
        case 'chat:deleteSession':
          if (message.sessionId) {
            await this._deleteSession(webview, message.sessionId);
          }
          break;
        case 'chat:abort':
          await this._abortMessage(webview, message.sessionId);
          break;
        case 'chat:exportSession':
          if (message.sessionId) {
            await this._exportSession(webview, message.sessionId);
          }
          break;
        case 'chat:getConfig':
          await this._fetchConfig(webview);
          break;
        case 'chat:getAgents':
          await this._fetchAgents(webview);
          break;
        case 'chat:revertMessage':
          if (message.sessionId) {
            await this._revertMessage(webview, message.sessionId);
          }
          break;
        case 'chat:unrevertMessage':
          if (message.sessionId) {
            await this._unrevertMessage(webview, message.sessionId);
          }
          break;
      }
    });

    webviewView.onDidDispose(() => {
      this._cleanup();
    });
  }

  private _cleanup() {
    if (this._sseCleanup) this._sseCleanup();
    if (this._urlRetryTimer) {
      clearInterval(this._urlRetryTimer);
      this._urlRetryTimer = null;
    }
  }

  // ── SSE handling ──────────────────────────────

  private _handleSSEEvent(webview: vscode.Webview, eventType: string, props: Record<string, unknown>) {
    const sid = props.sessionID as string | undefined;
    if (!sid) return;

    // After abort, discard all SSE events for this session
    if (this._abortedSessions.has(sid)) return;

    switch (eventType) {
      case 'message.part.updated': {
        const part = props.part as any;
        if (!part?.id) break;
        // Discard parts from user messages to avoid echo
        if (messageRoles.get(part.messageID) === 'user') break;
        let state = streams.get(part.messageID);
        if (!state) {
          state = { sessionID: sid, parts: new Map(), done: false, timeout: null };
          streams.set(part.messageID, state);
        }
        if (state.done) break;
        const existing = state.parts.get(part.id) || { type: part.type, text: '' };
        existing.type = part.type || existing.type;
        if (part.text !== undefined && part.text !== null) {
          existing.text = part.text;
        }
        state.parts.set(part.id, existing);
        this._flushStream(webview, sid, part.messageID, state);
        break;
      }
      case 'message.part.delta': {
        const mid = props.messageID as string | undefined;
        const pid = props.partID as string | undefined;
        const delta = props.delta as string | undefined;
        if (!mid || !pid || !delta) break;
        // Discard deltas from user messages to avoid echo
        if (messageRoles.get(mid) === 'user') break;
        let state = streams.get(mid);
        if (!state) {
          state = { sessionID: sid, parts: new Map(), done: false, timeout: null };
          streams.set(mid, state);
        }
        if (state.done) break;
        const existing = state.parts.get(pid) || { type: 'text', text: '' };
        existing.text += delta;
        state.parts.set(pid, existing);
        this._flushStream(webview, sid, mid, state);
        break;
      }
      case 'message.updated': {
        const info = props.info as any;
        if (!info?.id) break;

        // Cache the role so we can filter user-message events
        if (info.role) messageRoles.set(info.id, info.role);

        // If this user message was already being streamed (parts arrived before message.updated), remove it
        if (info.role === 'user') {
          const state = streams.get(info.id);
          if (state) {
            state.done = true;
            if (state.timeout) clearTimeout(state.timeout);
            streams.delete(info.id);
            webview.postMessage({
              type: 'chat:removeMessage',
              messageId: info.id,
            });
          }
          break;
        }

        const state = streams.get(info.id);
        if (!state || state.done) break;
        if (info.finish === 'stop' || info.finish === 'end_turn') {
          state.done = true;
          this._flushStream(webview, sid, info.id, state, true);
        }
        break;
      }
      case 'message.created': {
        const createdInfo = props.info as any;
        if (createdInfo?.id && createdInfo?.role) messageRoles.set(createdInfo.id, createdInfo.role);
        break;
      }

      case 'session.status': {
        const status = props.status as any;
        webview.postMessage({
          type: 'chat:sessionStatus',
          sessionId: sid,
          busy: status?.type === 'busy',
        });
        if (status?.type !== 'busy') {
          void this._getMessages(webview, sid);
        }
        break;
      }
      case 'session.updated': {
        const info = props.info as any;
        this._listSessions(webview);
        if (info?.properties) {
          append('Session', 'SSE properties: ' + JSON.stringify(info.properties).slice(0, 500));
          webview.postMessage({
            type: 'chat:sessionInfo',
            sessionId: sid,
            properties: info.properties,
          });
        } else {
          append('Session', 'SSE session.updated: no properties in info');
        }
        break;
      }
    }
  }

  private _flushStream(webview: vscode.Webview, sessionId: string, messageId: string, state: StreamState, done = false) {
    // Do the actual post — debounced below to batch rapid deltas
    const doFlush = () => {
      const relevant = ['text', 'reasoning'];
      const parts = Array.from(state.parts.values())
        .filter((p) => relevant.includes(p.type))
        .map(partToPlain);

      webview.postMessage({
        type: 'chat:streamUpdate',
        sessionId,
        messageId,
        parts,
        done: state.done || done,
      });

      if (state.done || done) {
        setTimeout(() => streams.delete(messageId), 1000);
      }
    };

    // Debounce: flush immediately when done, otherwise batch rapid deltas
    if (state.done || done) {
      if (state.timeout) clearTimeout(state.timeout);
      state.timeout = null;
      doFlush();
    } else {
      if (state.timeout) clearTimeout(state.timeout);
      state.timeout = setTimeout(doFlush, 35);
    }
  }

  // ── Status ────────────────────────────────────

  private _sendStatus(webview: vscode.Webview) {
    const url = getServeUrl();
    webview.postMessage({
      type: 'chat:status',
      connected: !!url,
      url,
    });
  }

  // ── Session CRUD ──────────────────────────────

  private async _listSessions(webview: vscode.Webview) {
    const url = getServeUrl();
    if (!url) return;
    try {
      const result = await apiRequest(url, 'GET', '/session');
      if (result.status === 200 && Array.isArray(result.data)) {
        for (const s of result.data) {
          append('Session', JSON.stringify({ id: s.id?.slice(0,8), tokens: s.tokens, cost: s.cost, model: s.model }));
        }
        webview.postMessage({ type: 'chat:sessions', sessions: result.data });
      }
    } catch (err: unknown) {
      webview.postMessage({ type: 'chat:error', message: String(err) });
    }
  }

  private async _createSession(webview: vscode.Webview) {
    const url = getServeUrl();
    if (!url) return;
    try {
      const result = await apiRequest(url, 'POST', '/session', {});
      if (result.status === 200 || result.status === 201) {
        const session = result.data as any;
        this._listSessions(webview);
        webview.postMessage({
          type: 'chat:sessionCreated',
          sessionId: session.id,
        });
      }
    } catch (err: unknown) {
      webview.postMessage({ type: 'chat:error', message: String(err) });
    }
  }

  private async _getMessages(webview: vscode.Webview, sessionId: string) {
    const url = getServeUrl();
    if (!url) return;
    try {
      const result = await apiRequest(url, 'GET', `/session/${sessionId}/message`);
      if (result.status === 200 && Array.isArray(result.data)) {
        const messages = (result.data as any[]).map((msg: any) => ({
          id: msg.info?.id || '',
          role: msg.info?.role || 'user',
          parts: (msg.parts || [])
            .filter((p: any) => p.type === 'text' || p.type === 'reasoning')
            .map((p: any) => ({ type: p.type, text: p.text || '' })),
          timestamp: msg.info?.time?.created || 0,
          model: msg.info?.modelID || msg.info?.model?.id || msg.info?.model,
          provider: msg.info?.provider,
          cost: msg.info?.cost,
          tokens: msg.info?.tokens,
          stats: msg.info?.stats,
        }));
        webview.postMessage({ type: 'chat:messages', sessionId, messages });
      }
    } catch (err: unknown) {
      webview.postMessage({ type: 'chat:error', message: String(err) });
    }
  }

  private async _deleteSession(webview: vscode.Webview, sessionId: string) {
    const url = getServeUrl();
    if (!url) return;
    try {
      await apiRequest(url, 'DELETE', `/session/${sessionId}`);
      this._listSessions(webview);
    } catch (err: unknown) {
      webview.postMessage({ type: 'chat:error', message: String(err) });
    }
  }

  // ── Send (async via SSE) ──────────────────────

  private async _sendMessage(webview: vscode.Webview, sessionId: string, text: string, model?: string, provider?: string, agent?: string) {
    const url = getServeUrl();
    if (!url) {
      webview.postMessage({ type: 'chat:error', message: 'opencode serve not connected' });
      return;
    }

    this._abortedSessions.delete(sessionId);

    webview.postMessage({
      type: 'chat:messageSent',
      sessionId,
      text,
    });

    try {
      const body: Record<string, unknown> = {
        parts: [{ type: 'text', text }],
      };
      if (agent) body.agent = agent === 'default' ? undefined : agent;
      if (model && provider) body.model = { modelID: model, providerID: provider };
      const result = await apiRequest(url, 'POST', `/session/${sessionId}/prompt_async`, body);
      if (result.status !== 204) {
        webview.postMessage({ type: 'chat:error', message: `Server returned ${result.status}: ${JSON.stringify(result.data)}` });
      }
    } catch (err: unknown) {
      webview.postMessage({ type: 'chat:error', message: String(err) });
    }
  }

  private async _abortMessage(webview: vscode.Webview, sessionId: string) {
    const url = getServeUrl();
    if (!url) return;
    // Block SSE events FIRST, then tell server to abort
    this._abortedSessions.add(sessionId);
    for (const [mid, state] of streams) {
      if (state.sessionID === sessionId && !state.done) {
        state.done = true;
        state.parts.clear();
        this._flushStream(webview, sessionId, mid, state, true);
      }
    }
    try {
      await apiRequest(url, 'POST', `/session/${sessionId}/abort`);
    } catch {
      // ignore
    }
  }

  // ── Config & Agents ───────────────────────────

  private async _fetchConfig(webview: vscode.Webview) {
    const url = getServeUrl();
    if (!url) return;
    try {
      const result = await apiRequest(url, 'GET', '/config/providers');
      if (result.status === 200) {
        webview.postMessage({ type: 'chat:config', config: result.data });
      }
    } catch { /* ignore */ }
  }

  private async _fetchAgents(webview: vscode.Webview) {
    const url = getServeUrl();
    if (!url) return;
    try {
      const result = await apiRequest(url, 'GET', '/agent');
      if (result.status === 200 && Array.isArray(result.data)) {
        webview.postMessage({ type: 'chat:agents', agents: result.data });
      }
    } catch { /* ignore */ }
  }

  // ── Undo / Redo ───────────────────────────────

  private async _revertMessage(webview: vscode.Webview, sessionId: string) {
    const url = getServeUrl();
    if (!url) return;
    try {
      // Revert the latest assistant message
      const msgs = await apiRequest(url, 'GET', `/session/${sessionId}/message`);
      if (msgs.status !== 200 || !Array.isArray(msgs.data)) return;
      const lastAssistant = [...msgs.data].reverse().find((m: any) => m.info?.role === 'assistant');
      if (!lastAssistant) return;
      await apiRequest(url, 'POST', `/session/${sessionId}/revert`, {
        messageID: lastAssistant.info.id,
      });
      this._getMessages(webview, sessionId);
    } catch { /* ignore */ }
  }

  private async _unrevertMessage(webview: vscode.Webview, sessionId: string) {
    const url = getServeUrl();
    if (!url) return;
    try {
      await apiRequest(url, 'POST', `/session/${sessionId}/unrevert`);
      this._getMessages(webview, sessionId);
    } catch { /* ignore */ }
  }

  // ── Export ────────────────────────────────────

  private async _exportSession(webview: vscode.Webview, sessionId: string) {
    const url = getServeUrl();
    if (!url) return;
    try {
      const result = await apiRequest(url, 'GET', `/session/${sessionId}/message`);
      if (result.status !== 200 || !Array.isArray(result.data)) return;

      const lines: string[] = ['# OpenCode Chat Export\n'];
      for (const msg of result.data as any[]) {
        const role = msg.info?.role || 'unknown';
        const text = (msg.parts || [])
          .filter((p: any) => p.type === 'text' || p.type === 'reasoning')
          .map((p: any) => p.text || '')
          .join('\n');
        if (text) {
          lines.push(`## ${role}\n\n${text}\n`);
        }
      }
      const doc = await vscode.workspace.openTextDocument({
        content: lines.join('\n'),
        language: 'markdown',
      });
      await vscode.window.showTextDocument(doc);
    } catch {
      // ignore
    }
  }

  // ── HTML ──────────────────────────────────────

  private _getHtml(webview: vscode.Webview): string {
    const scriptPath = vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'chat.js');
    const scriptContent = fs.readFileSync(scriptPath.fsPath, 'utf-8');
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'unsafe-inline'; connect-src http://localhost:* http://127.0.0.1:*;">
  <title>OpenCode Chat</title>
</head>
<body>
  <div id="root"></div>
  <script>${scriptContent}</script>
</body>
</html>`;
  }
}
