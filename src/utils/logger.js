'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { EventEmitter } = require('node:events');
const winston = require('winston');

const logEmitter = new EventEmitter();
logEmitter.setMaxListeners(50);

const MAX_RING = 500;
const recentLogs = [];

let loggerInstance = null;

function recordEntry(entry) {
  const normalized = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: entry.timestamp || new Date().toISOString(),
    level: entry.level || 'info',
    category: entry.category || 'system',
    botId: entry.botId || null,
    message: typeof entry.message === 'string' ? entry.message : String(entry.message),
    meta: entry.meta || null,
  };
  recentLogs.push(normalized);
  if (recentLogs.length > MAX_RING) recentLogs.shift();
  logEmitter.emit('log', normalized);
  return normalized;
}

function createLogger({ logDir, level = 'info', silent = false } = {}) {
  const transports = [];

  if (logDir) {
    fs.mkdirSync(logDir, { recursive: true });
    transports.push(
      new winston.transports.File({
        filename: path.join(logDir, 'error.log'),
        level: 'error',
        maxsize: 5 * 1024 * 1024,
        maxFiles: 3,
      }),
      new winston.transports.File({
        filename: path.join(logDir, 'platform.log'),
        maxsize: 10 * 1024 * 1024,
        maxFiles: 5,
      })
    );
  }

  if (!silent) {
    transports.push(
      new winston.transports.Console({
        format: winston.format.combine(
          winston.format.colorize(),
          winston.format.timestamp({ format: 'HH:mm:ss' }),
          winston.format.printf(({ timestamp, level: lvl, message, category, botId }) => {
            const tag = [category, botId].filter(Boolean).join(':');
            return `${timestamp} [${lvl}]${tag ? ` [${tag}]` : ''} ${message}`;
          })
        ),
      })
    );
  } else if (transports.length === 0) {
    transports.push(new winston.transports.Console({ silent: true }));
  }

  const winstonLogger = winston.createLogger({
    level,
    format: winston.format.combine(
      winston.format.timestamp(),
      winston.format.errors({ stack: true }),
      winston.format.json()
    ),
    transports,
  });

  const wrapped = {
    raw: winstonLogger,
    emitter: logEmitter,
    getRecent(limit = 100, filter = {}) {
      let items = recentLogs;
      if (filter.level) items = items.filter((l) => l.level === filter.level);
      if (filter.category) items = items.filter((l) => l.category === filter.category);
      if (filter.botId) items = items.filter((l) => l.botId === filter.botId);
      if (filter.search) {
        const q = String(filter.search).toLowerCase();
        items = items.filter(
          (l) =>
            l.message.toLowerCase().includes(q) ||
            (l.category && l.category.toLowerCase().includes(q))
        );
      }
      return items.slice(-limit).reverse();
    },
    clearRecent() {
      recentLogs.length = 0;
    },
    log(levelName, message, opts = {}) {
      const meta = {
        category: opts.category || 'system',
        botId: opts.botId || null,
        meta: opts.meta || null,
      };
      winstonLogger.log(levelName, message, meta);
      return recordEntry({ level: levelName, message, ...meta });
    },
    info(message, opts) {
      return this.log('info', message, opts);
    },
    warn(message, opts) {
      return this.log('warn', message, opts);
    },
    error(message, opts) {
      return this.log('error', message, opts);
    },
    debug(message, opts) {
      return this.log('debug', message, opts);
    },
    child(defaultOpts = {}) {
      return {
        info: (msg, o) => wrapped.info(msg, { ...defaultOpts, ...o }),
        warn: (msg, o) => wrapped.warn(msg, { ...defaultOpts, ...o }),
        error: (msg, o) => wrapped.error(msg, { ...defaultOpts, ...o }),
        debug: (msg, o) => wrapped.debug(msg, { ...defaultOpts, ...o }),
      };
    },
  };

  loggerInstance = wrapped;
  return wrapped;
}

function getLogger() {
  if (!loggerInstance) {
    loggerInstance = createLogger({ level: 'info' });
  }
  return loggerInstance;
}

module.exports = { createLogger, getLogger, logEmitter };
