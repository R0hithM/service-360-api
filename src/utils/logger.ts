import { isDevelopment } from '../config/env';

// ---------------------------------------------------------------------------
// Simple structured logger (replace with pino / winston for production)
// ---------------------------------------------------------------------------

type LogLevel = 'info' | 'warn' | 'error' | 'debug';

const LOG_LEVELS: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

function shouldLog(level: LogLevel): boolean {
  const minLevel: LogLevel = isDevelopment() ? 'debug' : 'info';
  return LOG_LEVELS[level] >= LOG_LEVELS[minLevel];
}

function formatLog(level: LogLevel, message: string, meta?: unknown): void {
  if (!shouldLog(level)) return;

  const timestamp = new Date().toISOString();
  const prefix = `[${timestamp}] [${level.toUpperCase()}]`;
  const metaStr = meta !== undefined ? ` ${JSON.stringify(meta)}` : '';

  switch (level) {
    case 'error':
      console.error(`${prefix} ${message}${metaStr}`);
      break;
    case 'warn':
      console.warn(`${prefix} ${message}${metaStr}`);
      break;
    case 'debug':
      console.debug(`${prefix} ${message}${metaStr}`);
      break;
    default:
      console.log(`${prefix} ${message}${metaStr}`);
  }
}

export const logger = {
  info(message: string, meta?: unknown): void {
    formatLog('info', message, meta);
  },
  warn(message: string, meta?: unknown): void {
    formatLog('warn', message, meta);
  },
  error(message: string, meta?: unknown): void {
    formatLog('error', message, meta);
  },
  debug(message: string, meta?: unknown): void {
    formatLog('debug', message, meta);
  },
};
