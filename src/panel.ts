import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { apiRequest } from './api/client';
import { MessageToExtension, MessageToWebview } from './api/types';
import { append } from './log';

export class ApiTesterPanel implements vscode.WebviewViewProvider {
  private _view?: vscode.WebviewView;

  constructor(private context: vscode.ExtensionContext) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this._view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.context.extensionUri, 'dist')],
    };

    const webview = webviewView.webview;
    webview.html = this._getHtml(webview);

    webview.onDidReceiveMessage(async (message: MessageToExtension) => {
      if (message.type === 'apiRequest') {
        try {
          append('UI', `API Test: ${message.method} ${message.path}`);
          const result = await apiRequest(
            message.serverUrl,
            message.method,
            message.path,
            message.body,
            message.params
          );
          const response: MessageToWebview = {
            type: 'apiResponse',
            requestId: message.requestId,
            ...result,
          };
          webview.postMessage(response);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          webview.postMessage({
            type: 'apiResponse',
            requestId: message.requestId,
            status: 0,
            statusText: 'Error',
            data: { error: msg },
            duration: 0,
          } satisfies MessageToWebview);
        }
      }
    });
  }

  private _getHtml(webview: vscode.Webview): string {
    const scriptPath = vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview.js');
    const scriptContent = fs.readFileSync(scriptPath.fsPath, 'utf-8');

    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width,initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'unsafe-inline';">
  <title>OpenCode API Tester</title>
</head>
<body>
  <div id="root"></div>
  <script>${scriptContent}</script>
</body>
</html>`;
  }
}
