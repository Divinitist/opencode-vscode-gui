import * as fs from 'fs';

const LOG_PATH = 'D:\\Projects\\opencode-vscode-gui\\log.txt';

export function initializeLogger() {
  append('SYSTEM', `Logger initialized at ${LOG_PATH}`);
}

export function append(level: string, message: string) {
  const timestamp = new Date().toISOString().replace('T', ' ').substring(0, 23);
  const lines = message.split('\n');
  for (const line of lines) {
    const entry = `[${timestamp}] [${level}] ${line}\n`;
    try {
      fs.appendFileSync(LOG_PATH, entry, 'utf-8');
    } catch {
      // silent fail
    }
  }
}
