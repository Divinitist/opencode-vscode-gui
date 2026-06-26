import * as vscode from 'vscode';
import { initializeLogger, append } from './log';
import { ApiTesterPanel } from './panel';
import { ChatPanel } from './panel-chat';
import { startServe, stopServe } from './serve';
import { connectSSE } from './sse-client';

export function activate(context: vscode.ExtensionContext) {
  initializeLogger();
  append('SYSTEM', 'Extension activated');

  // Auto-start opencode serve (port 0, auto-detect)
  startServe().then((url) => {
    if (url) {
      append('SYSTEM', `Serve ready at ${url}`);
      connectSSE(url);
    }
  }).catch((err) => {
    append('SYSTEM', `Failed to start serve: ${err.message}`);
  });

  // API Tester sidebar
  const apiTesterProvider = new ApiTesterPanel(context);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('opencodeApiTester.sidebar', apiTesterProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    })
  );

  // Chat sidebar
  const chatProvider = new ChatPanel(context);
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider('opencodeChat.sidebar', chatProvider, {
      webviewOptions: { retainContextWhenHidden: true },
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('opencode.apiTester.start', () => {
      vscode.commands.executeCommand('workbench.view.extension.opencode');
    })
  );
}

export function deactivate() {
  append('SYSTEM', 'Extension deactivated');
  stopServe();
}
