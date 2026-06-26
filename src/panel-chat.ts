import * as vscode from 'vscode';
import * as fs from 'fs';
import { apiRequest } from './api/client';
import { append } from './log';
import { getServeUrl } from './serve';

export interface ChatMessage {
  type: 'user' | 'assistant' | 'system' | 'error';
  text: string;
  timestamp: number;
  sessionId?: string;
}

export class ChatPanel implements vscode.WebviewViewProvider {
  private _view?: vscode.WebviewView;
  private _sessions: { id: string; title?: string }[] = [];
  private _currentSessionId: string | null = null;

  constructor(private context: vscode.ExtensionContext) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this._view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist')],
    };

    const webview = webviewView.webview;
    webview.html = this._getHtml(webview);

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
          this._currentSessionId = message.sessionId;
          if (message.sessionId) {
            await this._getMessages(webview, message.sessionId);
          }
          break;

        case 'chat:sendMessage': {
          const sid = message.sessionId || this._currentSessionId;
          if (!sid) {
            await this._createSession(webview);
            // Re-send with new session
            setTimeout(() => {
              if (this._currentSessionId) {
                this._sendMessage(webview, this._currentSessionId, message.text);
              }
            }, 500);
            return;
          }
          await this._sendMessage(webview, sid, message.text);
          break;
        }

        case 'chat:deleteSession':
          if (message.sessionId) {
            await this._deleteSession(webview, message.sessionId);
          }
          break;
      }
    });
  }

  private _sendStatus(webview: vscode.Webview) {
    const url = getServeUrl();
    webview.postMessage({
      type: 'chat:status',
      connected: !!url,
      url,
    });
  }

  private async _listSessions(webview: vscode.Webview) {
    const url = getServeUrl();
    if (!url) return;

    try {
      const result = await apiRequest(url, 'GET', '/session');
      if (result.status === 200 && Array.isArray(result.data)) {
        webview.postMessage({
          type: 'chat:sessions',
          sessions: result.data,
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      webview.postMessage({ type: 'chat:error', message: msg });
    }
  }

  private async _createSession(webview: vscode.Webview) {
    const url = getServeUrl();
    if (!url) return;

    try {
      const result = await apiRequest(url, 'POST', '/session', {});
      if (result.status === 200 || result.status === 201) {
        const session = result.data as any;
        this._currentSessionId = session.id;

        // Refresh session list
        await this._listSessions(webview);

        webview.postMessage({
          type: 'chat:sessionCreated',
          sessionId: session.id,
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      webview.postMessage({ type: 'chat:error', message: msg });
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
          parts: (msg.parts || []).map((p: any) => ({
            type: p.type,
            text: p.text || '',
          })),
          timestamp: msg.info?.time?.created || 0,
        }));
        webview.postMessage({
          type: 'chat:messages',
          sessionId,
          messages,
        });
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      webview.postMessage({ type: 'chat:error', message: msg });
    }
  }

  private async _sendMessage(webview: vscode.Webview, sessionId: string, text: string) {
    const url = getServeUrl();
    if (!url) return;

    webview.postMessage({
      type: 'chat:messageSent',
      sessionId,
      text,
    });

    try {
      const result = await apiRequest(url, 'POST', `/session/${sessionId}/message`, {
        parts: [{ type: 'text', text }],
      });
      const data = result.data as any;
      const parts: { type: string; text?: string }[] = (data?.parts || []).map((p: any) => ({
        type: p.type,
        text: p.text || '',
      }));
      webview.postMessage({
        type: 'chat:reply',
        sessionId,
        parts,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      webview.postMessage({ type: 'chat:error', message: msg });
    }
  }

  private async _deleteSession(webview: vscode.Webview, sessionId: string) {
    const url = getServeUrl();
    if (!url) return;

    try {
      await apiRequest(url, 'DELETE', `/session/${sessionId}`);
      if (this._currentSessionId === sessionId) {
        this._currentSessionId = null;
      }
      await this._listSessions(webview);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      webview.postMessage({ type: 'chat:error', message: msg });
    }
  }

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
