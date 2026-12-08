/** Tiny logger with a bounded ring buffer (used by the settings page "日志" panel). */

export interface LogEntry {
  at: number;
  level: 'debug' | 'info' | 'warn' | 'error';
  tag: string;
  message: string;
}

const BUFFER_LIMIT = 600;
const buffer: LogEntry[] = [];

function push(level: LogEntry['level'], tag: string, message: string): void {
  const entry: LogEntry = { at: Date.now(), level, tag, message };
  buffer.push(entry);
  if (buffer.length > BUFFER_LIMIT) buffer.shift();
  const line = `[${tag}] ${message}`;
  if (level === 'error') console.error(`[${MOD_TAG}]`, line);
  else if (level === 'warn') console.warn(`[${MOD_TAG}]`, line);
  else console.log(`[${MOD_TAG}]`, line);
}

const MOD_TAG = 'AILN';

export class Logger {
  private tag: string;
  constructor(tag: string) {
    this.tag = tag;
  }
  debug(message: string): void { push('debug', this.tag, message); }
  info(message: string): void { push('info', this.tag, message); }
  warn(message: string): void { push('warn', this.tag, message); }
  error(message: string, err?: unknown): void {
    const suffix = err instanceof Error ? `: ${err.message}` : err ? `: ${String(err)}` : '';
    push('error', this.tag, message + suffix);
  }
}

/** Recent log lines as plain text (for copy/paste in bug reports). */
export function dumpLogs(): string {
  return buffer.map((e) => `${new Date(e.at).toISOString()} ${e.level.toUpperCase()} [${e.tag}] ${e.message}`).join('\n');
}

export function recentLogs(): LogEntry[] {
  return buffer.slice(-40);
}

/**
 * Startup + scene-injection diagnostic lines, independent of the 40-line
 * recent window. High-frequency tags (Doll) are excluded so the boot chain and
 * scene probe stay visible even after the editor redraws many times.
 */
export function diagnosticLogs(): LogEntry[] {
  const keep = new Set(['Main', 'SceneInject', 'Inject']);
  return buffer.filter((e) => keep.has(e.tag) || e.level === 'warn' || e.level === 'error').slice(-40);
}
