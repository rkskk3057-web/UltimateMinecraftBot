'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const dotenv = require('dotenv');

const ROOT_DIR = path.resolve(__dirname, '..', '..');
dotenv.config({ path: path.join(ROOT_DIR, '.env'), quiet: true });

const defaultConfigPath = path.join(ROOT_DIR, 'config', 'default.json');
const defaultConfig = JSON.parse(fs.readFileSync(defaultConfigPath, 'utf8'));

function toBool(val, fallback = false) {
  if (val === undefined || val === null || val === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(val).trim().toLowerCase());
}

function toInt(val, fallback) {
  const n = Number.parseInt(val, 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function resolveDir(p, fallback) {
  const raw = p || fallback;
  return path.isAbsolute(raw) ? raw : path.resolve(ROOT_DIR, raw);
}

function loadConfig(overrides = {}) {
  const dataDir = path.dirname(resolveDir(overrides.dbPath || process.env.DB_PATH, './data/platform.sqlite'));
  const backupDir = resolveDir(overrides.backupDir || process.env.BACKUP_DIR, './backups');
  const logDir = resolveDir(overrides.logDir || process.env.LOG_DIR, './logs');
  const pluginsDir = resolveDir(overrides.pluginsDir || process.env.PLUGINS_DIR, './plugins');

  for (const dir of [dataDir, backupDir, logDir, pluginsDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const sessionSecret =
    overrides.sessionSecret ||
    process.env.SESSION_SECRET ||
    crypto.randomBytes(32).toString('hex');
  const aiKeyNames = { openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY', gemini: 'GEMINI_API_KEY' };
  const aiProvider = String(overrides.aiProvider || process.env.AI_PROVIDER || 'none').trim().toLowerCase();
  const aiProviderOrder = String(process.env.AI_PROVIDER_ORDER || 'openai,anthropic,gemini')
    .split(',')
    .map((provider) => provider.trim().toLowerCase())
    .filter((provider, index, providers) =>
      ['openai', 'anthropic', 'gemini'].includes(provider) && providers.indexOf(provider) === index
    );
  const orderedAIProviders = aiProvider !== 'auto' && aiProvider !== 'none'
    ? [aiProvider, ...aiProviderOrder.filter((provider) => provider !== aiProvider)]
    : aiProviderOrder;
  const aiProviders = aiProvider === 'none' ? [] : orderedAIProviders
    .filter((provider) => {
      const keyName = aiKeyNames[provider];
      if (!keyName) return false;
      return Boolean(process.env[keyName] || (overrides.aiProvider === provider && overrides.aiApiKey));
    })
    .map((provider) => ({
      provider,
      model:
        process.env[`AI_${provider.toUpperCase()}_MODEL`] ||
        (provider === orderedAIProviders[0] ? overrides.aiModel || process.env.AI_MODEL : '') ||
        '',
      apiKey:
        process.env[aiKeyNames[provider]] ||
        (aiProvider === provider ? overrides.aiApiKey : '') ||
        '',
    }));
  const activeAIProvider = aiProvider === 'auto'
    ? aiProviders[0]?.provider || 'auto'
    : aiProvider;

  return {
    rootDir: ROOT_DIR,
    appName: defaultConfig.appName,
    env: overrides.env || process.env.NODE_ENV || 'development',
    host: overrides.host || process.env.HOST || '127.0.0.1',
    port: toInt(overrides.port ?? process.env.PORT, 3000),
    auth: {
      enabled: toBool(overrides.authEnabled ?? process.env.DASHBOARD_AUTH_ENABLED, false),
      adminUsername: overrides.adminUsername || process.env.ADMIN_USERNAME || 'admin',
      adminPassword: overrides.adminPassword ?? process.env.ADMIN_PASSWORD ?? '',
      sessionSecret,
      sessionTtlMs: 24 * 60 * 60 * 1000,
    },
    rateLimit: {
      max: toInt(process.env.API_RATE_LIMIT_MAX, 300),
      windowMs: toInt(process.env.API_RATE_LIMIT_WINDOW_MS, 60000),
    },
    paths: {
      rootDir: ROOT_DIR,
      publicDir: path.join(ROOT_DIR, 'public'),
      dbPath: resolveDir(overrides.dbPath || process.env.DB_PATH, './data/platform.sqlite'),
      backupDir,
      logDir,
      pluginsDir,
      configDir: path.join(ROOT_DIR, 'config'),
    },
    backup: {
      intervalMinutes: toInt(process.env.BACKUP_INTERVAL_MINUTES, 60),
      keepCount: toInt(process.env.BACKUP_KEEP_COUNT, 12),
    },
    logging: {
      level: overrides.logLevel || process.env.LOG_LEVEL || 'info',
    },
    ai: {
      provider: activeAIProvider,
      providers: aiProviders,
      model: overrides.aiModel || process.env.AI_MODEL || '',
      apiKey: overrides.aiApiKey || '',
      timeoutMs: toInt(process.env.AI_TIMEOUT_MS, 12000),
      maxRequestsPerHour: toInt(process.env.AI_MAX_REQUESTS_PER_HOUR, 20),
    },
    limits: {
      maxTotalBots: toInt(overrides.maxTotalBots ?? process.env.MAX_TOTAL_BOTS, defaultConfig.limits.maxTotalBots),
      maxJavaBots: toInt(overrides.maxJavaBots ?? process.env.MAX_JAVA_BOTS, defaultConfig.limits.maxJavaBots),
      maxBedrockBots: toInt(overrides.maxBedrockBots ?? process.env.MAX_BEDROCK_BOTS, defaultConfig.limits.maxBedrockBots),
      maxConcurrentConnects: toInt(process.env.MAX_CONCURRENT_CONNECTS, defaultConfig.limits.maxConcurrentConnects),
      maxReconnectAttempts: toInt(process.env.MAX_RECONNECT_ATTEMPTS, defaultConfig.limits.maxReconnectAttempts),
      reconnectBaseDelayMs: toInt(process.env.RECONNECT_BASE_DELAY_MS, defaultConfig.limits.reconnectBaseDelayMs),
      chatMinIntervalMs: toInt(process.env.CHAT_MIN_INTERVAL_MS, defaultConfig.limits.chatMinIntervalMs),
      chatMaxLength: defaultConfig.limits.chatMaxLength,
      scriptTimeoutMs: toInt(process.env.SCRIPT_TIMEOUT_MS, defaultConfig.limits.scriptTimeoutMs),
      taskHistoryLimit: defaultConfig.limits.taskHistoryLimit,
      logHistoryLimit: defaultConfig.limits.logHistoryLimit,
    },
    editionSupport: structuredClone(defaultConfig.editionSupport),
    safety: structuredClone(defaultConfig.safety),
    defaults: structuredClone(defaultConfig.defaults),
  };
}

module.exports = { loadConfig, ROOT_DIR };
