'use strict';

const http = require('node:http');
const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const { rateLimit } = require('express-rate-limit');
const { Server: SocketIOServer } = require('socket.io');

const { loadConfig } = require('./config');
const { createLogger } = require('./utils/logger');
const { DatabaseManager } = require('./database');
const { AuthService } = require('./security/auth');
const { EventBus, EventAutomationService } = require('./events/EventBus');
const { ServerManager } = require('./managers/ServerManager');
const { BehaviourService } = require('./behaviours/BehaviourService');
const { BotManager } = require('./managers/BotManager');
const { NavigationService } = require('./navigation/NavigationService');
const { TaskQueue } = require('./automation/TaskQueue');
const { ChatAutomation } = require('./chat/ChatAutomation');
const { BehaviourAI } = require('./ai/BehaviourAI');
const { AIProviderService } = require('./ai/AIProviderService');
const { CommandService } = require('./commands/CommandService');
const { PluginManager } = require('./plugins/PluginManager');
const { ScriptEngine } = require('./scripts/ScriptEngine');
const { PerformanceMonitor } = require('./monitoring');
const { createApiRouter } = require('./api/router');
const { AppError } = require('./utils/errors');

async function createPlatform(configOverrides = {}) {
  const config = loadConfig(configOverrides);
  const logger = createLogger({
    logDir: configOverrides.logDir === null ? null : config.paths.logDir,
    level: config.logging.level,
    silent: Boolean(configOverrides.silentLogs),
  });

  const db = new DatabaseManager({
    dbPath: configOverrides.dbPath || config.paths.dbPath,
    backupDir: config.paths.backupDir,
    backupKeepCount: config.backup.keepCount,
    logger,
  }).init();

  const auth = new AuthService({ db, config, logger });
  await auth.init();

  const eventBus = new EventBus();
  const serverManager = new ServerManager({ db, logger });
  const behaviourService = new BehaviourService({ db, logger });
  const botManager = new BotManager({ db, config, logger, eventBus, serverManager, behaviourService });
  botManager.loadFromDatabase();

  const navigationService = new NavigationService({ botManager, logger });
  const taskQueue = new TaskQueue({ db, botManager, navigationService, eventBus, logger });
  const chatAutomation = new ChatAutomation({ db, botManager, logger });
  const eventAutomation = new EventAutomationService({ db, eventBus, logger });
  const behaviourAI = new BehaviourAI({ db, botManager, navigationService, taskQueue, logger });
  const aiProvider = new AIProviderService(config.ai);
  const commandService = new CommandService({ db, botManager, navigationService, logger });
  const scriptEngine = new ScriptEngine({
    db,
    botManager,
    navigationService,
    logger,
    timeoutMs: config.limits.scriptTimeoutMs,
  });
  const pluginManager = new PluginManager({
    db,
    pluginsDir: config.paths.pluginsDir,
    logger,
    commandService,
    taskQueue,
    eventBus,
    botManager,
  });

  // Wire event-rule actions
  eventAutomation.registerActionHandlers({
    log: ({ rule, bot, interpolate }) => {
      const level = rule.actionPayload?.level || 'info';
      logger[level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'info'](
        interpolate(rule.actionPayload?.message || `Rule ${rule.name} fired`),
        { category: 'event-rule', botId: bot?.id || null }
      );
    },
    chat: async ({ rule, bot, interpolate }) => {
      if (bot && bot.engine.state === 'online') {
        await bot.sendChat(interpolate(rule.actionPayload?.message || ''));
      }
    },
    goHome: async ({ bot }) => {
      if (bot && bot.home) await navigationService.execute(bot.id, { action: 'home' });
    },
    stopMovement: async ({ bot }) => {
      if (bot && bot.engine.state === 'online') await navigationService.execute(bot.id, { action: 'stop' });
    },
    pauseAutomation: ({ bot }) => bot?.pauseAutomation(),
    resumeAutomation: ({ bot }) => bot?.resumeAutomation(),
    enqueueTask: ({ rule, bot }) => {
      if (!bot) return;
      taskQueue.enqueue({
        botId: bot.id,
        type: rule.actionPayload?.type || 'wait',
        label: rule.actionPayload?.label || rule.name,
        payload: rule.actionPayload?.payload || {},
        priority: rule.actionPayload?.priority || 5,
      });
    },
    runScript: async ({ rule, bot, payload }) => {
      if (rule.actionPayload?.scriptId) {
        await scriptEngine.runScript(rule.actionPayload.scriptId, { botId: bot?.id || null, event: payload });
      }
    },
  });

  // Connect bot events -> chat automation, event rules, scripts
  eventBus.on('bot:event', ({ eventName, bot, payload }) => {
    if (eventName === 'chat') {
      chatAutomation.handleIncomingChat(bot, payload).catch(() => {});
    } else if (eventName === 'playerJoined') {
      chatAutomation.handlePlayerJoined(bot, payload).catch(() => {});
    }
    eventAutomation.handleEvent(eventName, bot, payload).catch(() => {});
    scriptEngine.handleEvent(eventName, bot, payload).catch(() => {});
  });

  pluginManager.loadAll();

  const monitor = new PerformanceMonitor({
    db,
    botManager,
    taskQueue,
    logger,
    sampleIntervalMs: configOverrides.sampleIntervalMs || 5000,
  });

  // Express app & HTTP server
  const app = express();
  app.disable('x-powered-by');
  app.use(
    helmet({
      hsts: false,
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          scriptSrcAttr: ["'none'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'", 'ws:', 'wss:'],
          frameSrc: ["'self'", 'http://127.0.0.1:*', 'http://localhost:*'],
          upgradeInsecureRequests: null,
        },
      },
    })
  );
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin) return cb(null, true);
        if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin)) return cb(null, true);
        return cb(null, false);
      },
      credentials: true,
    })
  );
  app.use(express.json({ limit: '2mb' }));

  const limiter = rateLimit({
    windowMs: config.rateLimit.windowMs,
    max: config.rateLimit.max,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'RATE_LIMITED', message: 'Too many requests, slow down.' },
  });
  app.use('/api', limiter);

  const server = http.createServer(app);
  const io = new SocketIOServer(server, {
    cors: { origin: false },
  });
  io.use(auth.socketAuthMiddleware());

  // Stream real-time events to dashboard clients
  eventBus.on('bot:status', (data) => io.emit('bot:status', data));
  eventBus.on('bot:created', (data) => io.emit('bot:created', data));
  eventBus.on('bot:deleted', (data) => io.emit('bot:deleted', data));
  eventBus.on('bot:chat', (data) => io.emit('bot:chat', data));
  eventBus.on('bot:activity', (data) => io.emit('bot:activity', data));
  eventBus.on('bot:error', (data) => io.emit('bot:error', data));
  eventBus.on('bot:radar', (data) => io.emit('bot:radar', data));
  eventBus.on('task:update', (data) => io.emit('task:update', data));
  logger.emitter.on('log', (entry) => io.emit('log', entry));
  monitor.onSample = (point) => io.emit('metrics', point);

  io.on('connection', (socket) => {
    socket.emit('connected', { message: 'Connected to Ultimate Minecraft Bot Platform' });
  });

  const ctx = {
    config,
    db,
    auth,
    logger,
    monitor,
    eventBus,
    serverManager,
    botManager,
    behaviourService,
    navigationService,
    taskQueue,
    chatAutomation,
    eventAutomation,
    behaviourAI,
    aiProvider,
    commandService,
    pluginManager,
    scriptEngine,
    io,
    app,
    server,
  };

  app.use('/api', createApiRouter(ctx));

  // Static dashboard assets
  app.use(express.static(config.paths.publicDir));

  // SPA fallback (Express 5 compatible middleware, no '*' wildcard)
  app.use((req, res, next) => {
    if (req.path.startsWith('/api')) {
      return res.status(404).json({ error: 'NOT_FOUND', message: `Endpoint not found: ${req.method} ${req.path}` });
    }
    res.sendFile(path.join(config.paths.publicDir, 'index.html'));
  });

  // Error handler
  app.use((err, req, res, _next) => {
    if (err instanceof AppError) {
      return res.status(err.statusCode).json(err.toJSON());
    }
    logger.error(`Unhandled API error: ${err.message}`, { category: 'api', meta: { path: req.path } });
    return res.status(err.statusCode || 500).json({
      error: 'INTERNAL_ERROR',
      message: config.env === 'production' ? 'Internal server error' : err.message,
    });
  });

  // Periodic automatic backups
  let backupTimer = null;
  if (!configOverrides.disableBackgroundTimers && config.backup.intervalMinutes > 0 && config.paths.dbPath !== ':memory:') {
    backupTimer = setInterval(() => {
      try {
        db.createBackup('auto');
      } catch (err) {
        logger.error(`Automatic backup failed: ${err.message}`, { category: 'database' });
      }
    }, config.backup.intervalMinutes * 60 * 1000);
    backupTimer.unref?.();
  }

  ctx.start = async (portOverride) => {
    const port = portOverride ?? config.port;
    const host = config.host;
    if (!configOverrides.disableBackgroundTimers) {
      monitor.start();
      taskQueue.start();
      behaviourAI.start();
      chatAutomation.refreshIntervals();
    }
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, host, () => {
        server.off('error', reject);
        resolve();
      });
    });
    const addr = server.address();
    logger.info(`${config.appName} listening on http://${host}:${addr.port}`, { category: 'server' });
    return addr;
  };

  ctx.shutdown = async () => {
    if (backupTimer) clearInterval(backupTimer);
    monitor.stop();
    taskQueue.stop();
    behaviourAI.stop();
    chatAutomation.stop();
    await botManager.shutdown();
    await new Promise((resolve) => io.close(() => resolve()));
    await new Promise((resolve) => (server.listening ? server.close(() => resolve()) : resolve()));
    db.close();
  };

  return ctx;
}

module.exports = { createPlatform };
