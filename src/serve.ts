import { spawn, ChildProcess } from 'child_process';
import * as vscode from 'vscode';
import { append } from './log';

let serveProcess: ChildProcess | null = null;
let detectedUrl: string = '';

export function getServeUrl(): string {
  return detectedUrl;
}

export function isServeRunning(): boolean {
  return serveProcess !== null && !serveProcess.killed && !!detectedUrl;
}

export async function startServe(): Promise<string> {
  if (isServeRunning()) {
    append('SERVE', `Already running at ${detectedUrl}`);
    return detectedUrl;
  }

  return new Promise<string>((resolve, reject) => {
    append('SERVE', 'Starting: opencode serve --port 0 (auto port)');

    const workspaceRoot =
      vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || process.cwd();

    const proc = spawn('cmd', ['/c', 'opencode', 'serve', '--port', '0'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd: workspaceRoot,
      windowsHide: true,
    });

    serveProcess = proc;

    const urlRegex = /http:\/\/[a-zA-Z0-9.-]+:\d+/i;

    const onData = (data: Buffer) => {
      const text = data.toString().trim();
      if (!text) return;
      append('SERVE', text);

      if (!detectedUrl) {
        const match = text.match(urlRegex);
        if (match) {
          detectedUrl = match[0];
          append('SERVE', `Detected URL: ${detectedUrl}`);
          resolve(detectedUrl);
        }
      }
    };

    proc.stdout?.on('data', onData);
    proc.stderr?.on('data', onData);

    proc.on('error', (err: Error) => {
      append('SERVE', `Failed to start: ${err.message}`);
      serveProcess = null;
      if (!detectedUrl) reject(err);
    });

    proc.on('exit', (code: number | null) => {
      append('SERVE', `Exited (code=${code})`);
      serveProcess = null;
      if (!detectedUrl) reject(new Error(`serve exited with code ${code}`));
    });

    // Timeout fallback: try to detect from health endpoint on common ports
    setTimeout(() => {
      if (!detectedUrl) {
        append('SERVE', 'Port detection timeout, trying fallback ports');
        tryPortFallback(resolve, [4096, 4097, 4098, 8080], 5);
      }
    }, 15000);
  });
}

async function tryPortFallback(
  resolve: (url: string) => void,
  ports: number[],
  retries: number
): Promise<void> {
  for (const port of ports) {
    try {
      const resp = await fetch(`http://localhost:${port}/global/health`, {
        signal: AbortSignal.timeout(2000),
      });
      if (resp.ok) {
        detectedUrl = `http://localhost:${port}`;
        append('SERVE', `Fallback detected URL: ${detectedUrl}`);
        resolve(detectedUrl);
        return;
      }
    } catch {
      // not this port
    }
  }

  if (retries > 0) {
    await new Promise((r) => setTimeout(r, 3000));
    return tryPortFallback(resolve, ports, retries - 1);
  }

  // Give up but don't reject — let the user try manually
  append('SERVE', 'Could not auto-detect serve URL');
  resolve('');
}

export function stopServe(): void {
  if (serveProcess && !serveProcess.killed) {
    append('SERVE', 'Stopping server');
    serveProcess.kill('SIGTERM');
    setTimeout(() => {
      if (serveProcess && !serveProcess.killed) {
        serveProcess.kill('SIGKILL');
      }
    }, 3000);
  }
  serveProcess = null;
  detectedUrl = '';
}
