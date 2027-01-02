'use strict';

const express = require('express');
const { getJavaEngineInfo } = require('../engines/java/info');
const { getBedrockEngineInfo } = require('../engines/bedrock/info');
const { SUPPORTED_EVENTS } = require('../events/EventBus');
const {
  parseBody,
  createServerSchema,
  updateServerSchema,
  createBotSchema,
  updateBotSchema,
  createGroupSchema,
  createProfileSchema,
  updateProfileSchema,
  movementSchema,
  chatSendSchema,
  createChatRuleSchema,
  createEventRuleSchema,
  createTaskSchema,
  createScriptSchema,
  updateScriptSchema,
  commandSchema,
  aiAdviceSchema,
} = require('../security/validation');
const { NotFoundError, ValidationError } = require('../utils/errors');

function createApiRouter(ctx) {
  const {
    config,
    db,
    auth,
    logger,
    monitor,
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
  } = ctx;

  const router = express.Router();

  // --- Public health & auth status ---
  router.get('/health', (req, res) => {
    const dbHealth = db.getHealth();
    res.json({
      status: dbHealth.healthy ? 'ok' : 'degraded',
      app: config.appName,
      version: '1.0.0',
      authEnabled: auth.isAuthEnabled(),
      uptimeSec: monitor.getDiagnostics().uptimeSec,
      database: dbHealth.healthy,
    });
  });

  router.get('/auth/status', (req, res) => {
    const token = auth.extractToken(req);
    const principal = auth.verifyApiKey(token) || auth.verifySession(token);
    res.json({
      authEnabled: auth.isAuthEnabled(),
      authenticated: Boolean(principal) || !auth.isAuthEnabled(),
      user: principal || (!auth.isAuthEnabled() ? { username: 'local-admin', role: 'admin' } : null),
    });
  });

  router.post('/auth/login', async (req, res) => {
    const { username, password } = req.body || {};
    const session = await auth.verifyLogin(username, password);
    res.cookie('umb_session', session.token, {
      httpOnly: true,
      sameSite: 'lax',
      maxAge: config.auth.sessionTtlMs,
    });
    res.json(session);
  });

  router.post('/auth/logout', (req, res) => {
    const token = auth.extractToken(req);
    auth.logout(token);
    res.clearCookie('umb_session');
    res.json({ ok: true });
  });

  // --- OpenAPI-style documentation ---
  router.get('/docs', (req, res) => {
    res.json({
      title: 'Ultimate Minecraft Bot Platform REST API',
      version: '1.0.0',
      basePath: '/api',
      authentication: 'Optional localhost-by-default. When enabled: Authorization: Bearer <token> or X-API-Key: umb_...',
      endpoints: [
        { method: 'GET', path: '/api/health', desc: 'Service & DB health check' },
        { method: 'GET', path: '/api/overview', desc: 'Dashboard summary metrics & counts' },
        { method: 'GET', path: '/api/engines', desc: 'Java & Bedrock engine info and compatibility matrix' },
        { method: 'GET/POST', path: '/api/servers', desc: 'List or create server profiles' },
        { method: 'PATCH/DELETE', path: '/api/servers/:id', desc: 'Update or delete server profile' },
        { method: 'GET/POST', path: '/api/bots', desc: 'List or create bots' },
        { method: 'GET/PATCH/DELETE', path: '/api/bots/:id', desc: 'Get detail, update, or delete bot' },
        { method: 'POST', path: '/api/bots/:id/start|stop|restart|pause|resume', desc: 'Control bot lifecycle' },
        { method: 'POST', path: '/api/bots/start-all|stop-all', desc: 'Bulk start/stop bots' },
        { method: 'POST', path: '/api/bots/:id/movement', desc: 'Movement, look, follow, goto, home' },
        { method: 'POST', path: '/api/bots/:id/chat', desc: 'Send chat message from bot' },
        { method: 'GET', path: '/api/bots/:id/inventory|world', desc: 'Read inventory & world awareness' },
        { method: 'GET/POST/DELETE', path: '/api/groups', desc: 'Manage bot groups & group movement' },
        { method: 'GET/POST/PATCH/DELETE', path: '/api/profiles', desc: 'Manage 15+ behaviour profiles' },
        { method: 'POST', path: '/api/profiles/:id/duplicate', desc: 'Duplicate a behaviour profile' },
        { method: 'GET/POST', path: '/api/tasks', desc: 'Task queue list & enqueue' },
        { method: 'POST', path: '/api/tasks/:id/pause|resume|cancel', desc: 'Control queued tasks' },
        { method: 'GET/POST/PATCH/DELETE', path: '/api/chat/rules', desc: 'Chat automation rules & filters' },
        { method: 'GET', path: '/api/chat/history', desc: 'Recent chat history' },
        { method: 'GET/POST/PATCH/DELETE', path: '/api/events/rules', desc: 'Event automation rules' },
        { method: 'GET', path: '/api/ai/decisions', desc: 'Local rule-based AI decision logs' },
        { method: 'GET/POST', path: '/api/ai/provider|advice', desc: 'Optional user-requested external AI advice; never controls bots' },
        { method: 'POST', path: '/api/commands', desc: 'Execute internal /bot command' },
        { method: 'GET/POST/PATCH', path: '/api/plugins', desc: 'List, toggle, configure plugins' },
        { method: 'GET/POST/PATCH/DELETE', path: '/api/scripts', desc: 'Manage workflow scripts' },
        { method: 'POST', path: '/api/scripts/:id/run', desc: 'Run sandboxed workflow script' },
        { method: 'GET', path: '/api/logs', desc: 'Activity & error logs' },
        { method: 'GET', path: '/api/monitoring', desc: 'Performance history & diagnostics' },
        { method: 'GET/POST', path: '/api/database/backups', desc: 'List or create SQLite backups' },
        { method: 'POST', path: '/api/database/restore', desc: 'Restore from backup file' },
        { method: 'GET/POST', path: '/api/database/export|import', desc: 'Export or import JSON configuration' },
        { method: 'GET/POST/DELETE', path: '/api/api-keys', desc: 'Manage SHA-256 hashed API keys' },
        { method: 'GET/PATCH', path: '/api/settings', desc: 'Read or update platform settings' },
      ],
    });
  });

  // --- Protected API routes ---
  router.use(auth.middleware());

  // Overview
  router.get('/overview', (req, res) => {
    const bots = botManager.listBots();
    const servers = serverManager.listServers();
    const metrics = monitor.getLatest();
    const taskStats = taskQueue.getStats();
    res.json({
      bots: {
        total: bots.length,
        online: bots.filter((b) => b.state === 'online').length,
        offline: bots.filter((b) => b.state !== 'online').length,
        java: bots.filter((b) => b.edition === 'java').length,
        bedrock: bots.filter((b) => b.edition === 'bedrock').length,
      },
      servers: {
        total: servers.length,
        java: servers.filter((s) => s.edition === 'java').length,
        bedrock: servers.filter((s) => s.edition === 'bedrock').length,
      },
      tasks: taskStats,
      metrics,
      plugins: pluginManager.listPlugins().filter((p) => p.enabled).length,
      widgets: pluginManager.listPlugins().flatMap((p) => p.widgets || []),
      recentLogs: logger.getRecent(15),
    });
  });

  // Engines & compatibility matrix
  router.get('/engines', (req, res) => {
    const java = getJavaEngineInfo();
    const bedrock = getBedrockEngineInfo();
    const matrix = [
      { feature: 'Server Connection & Version Config', java: 'supported', bedrock: 'supported', notes: 'Both independent adapters' },
      { feature: 'Authorized Offline & Microsoft Auth', java: 'supported', bedrock: 'supported', notes: 'Never bypasses server auth' },
      { feature: 'Player Detection & Join/Leave Events', java: 'supported', bedrock: 'supported', notes: 'Bedrock uses player_list packets' },
      { feature: 'Chat Send / Receive & Automation', java: 'supported', bedrock: 'supported', notes: 'Rate-limited anti-spam guards' },
      { feature: 'Movement Controls (WASD / Jump / Look)', java: 'supported', bedrock: 'supported', notes: 'Bedrock emits move_player packets' },
      { feature: 'Full A* Block Pathfinding', java: 'supported', bedrock: 'unsupported', notes: 'Java uses mineflayer-pathfinder' },
      { feature: 'Direct Coordinate Navigation / Follow', java: 'supported', bedrock: 'limited', notes: 'Bedrock steers straight-line only' },
      { feature: 'Entity Tracking', java: 'supported', bedrock: 'supported', notes: 'Radius-sorted nearby entities' },
      { feature: 'Dimension Info', java: 'supported', bedrock: 'supported', notes: 'Overworld / Nether / End' },
      { feature: 'Block Lookup & Biome Info', java: 'supported', bedrock: 'unsupported', notes: 'Requires full chunk state machine' },
      { feature: 'Inventory Monitoring', java: 'supported', bedrock: 'limited', notes: 'Bedrock is read-only best-effort' },
      { feature: 'Crafting / Furnace / Chest / Farming / Fishing', java: 'supported', bedrock: 'unsupported', notes: 'Java authorized test envs only' },
      { feature: 'Auto-Reconnect & Error Isolation', java: 'supported', bedrock: 'supported', notes: 'Configurable attempt limits' },
    ];
    res.json({ java, bedrock, matrix, limits: config.limits });
  });

  // Servers CRUD
  router.get('/servers', (req, res) => {
    res.json(serverManager.listServers({ edition: req.query.edition }));
  });
  router.post('/servers', (req, res) => {
    const data = parseBody(createServerSchema, req.body);
    res.status(201).json(serverManager.createServer(data));
  });
  router.patch('/servers/:id', (req, res) => {
    const data = parseBody(updateServerSchema, req.body);
    res.json(serverManager.updateServer(req.params.id, data));
  });
  router.delete('/servers/:id', (req, res) => {
    res.json(serverManager.deleteServer(req.params.id));
  });

  // Bots CRUD & lifecycle
  router.get('/bots', (req, res) => {
    res.json(
      botManager.listBots({
        edition: req.query.edition,
        state: req.query.state,
        search: req.query.search,
        sort: req.query.sort,
      })
    );
  });
  router.post('/bots', (req, res) => {
    const data = parseBody(createBotSchema, req.body);
    res.status(201).json(botManager.createBot(data));
  });
  router.post('/bots/start-all', async (req, res) => {
    res.json(await botManager.startAll({ edition: req.body?.edition }));
  });
  router.post('/bots/stop-all', async (req, res) => {
    res.json(await botManager.stopAll({ edition: req.body?.edition }));
  });
  router.get('/bots/:id', (req, res) => {
    res.json(botManager.getBotDetail(req.params.id));
  });
  router.patch('/bots/:id', (req, res) => {
    const data = parseBody(updateBotSchema, req.body);
    res.json(botManager.updateBot(req.params.id, data));
  });
  router.delete('/bots/:id', async (req, res) => {
    res.json(await botManager.deleteBot(req.params.id));
  });
  router.post('/bots/:id/start', async (req, res) => {
    res.json(await botManager.startBot(req.params.id));
  });
  router.post('/bots/:id/stop', async (req, res) => {
    res.json(await botManager.stopBot(req.params.id));
  });
  router.post('/bots/:id/restart', async (req, res) => {
    res.json(await botManager.restartBot(req.params.id));
  });
  router.post('/bots/:id/pause', (req, res) => {
    const bot = botManager.getBotInstance(req.params.id);
    bot.pauseAutomation();
    res.json(bot.getSummary());
  });
  router.post('/bots/:id/resume', (req, res) => {
    const bot = botManager.getBotInstance(req.params.id);
    bot.resumeAutomation();
    res.json(bot.getSummary());
  });
  router.post('/bots/:id/movement', async (req, res) => {
    const data = parseBody(movementSchema, req.body);
    res.json(await navigationService.execute(req.params.id, data));
  });
  router.post('/bots/:id/chat', async (req, res) => {
    const data = parseBody(chatSendSchema, req.body);
    const bot = botManager.getBotInstance(req.params.id);
    res.json(await bot.sendChat(data.message));
  });
  router.get('/bots/:id/inventory', (req, res) => {
    res.json(botManager.getBotInstance(req.params.id).engine.getInventory());
  });
  router.get('/bots/:id/world', (req, res) => {
    res.json(botManager.getBotInstance(req.params.id).engine.getWorldState());
  });
  router.get('/bots/:id/viewer', (req, res) => {
    res.json(botManager.getBotInstance(req.params.id).engine.getViewerStatus());
  });
  router.post('/bots/:id/viewer/start', async (req, res) => {
    const bot = botManager.getBotInstance(req.params.id);
    const status = await bot.engine.startViewer({
      firstPerson: req.body?.firstPerson !== false,
      viewDistance: req.body?.viewDistance ?? 4,
    });
    res.json(status);
  });
  router.post('/bots/:id/viewer/stop', (req, res) => {
    res.json(botManager.getBotInstance(req.params.id).engine.stopViewer());
  });

  // Groups
  router.get('/groups', (req, res) => res.json(botManager.listGroups()));
  router.post('/groups', (req, res) => {
    const data = parseBody(createGroupSchema, req.body);
    res.status(201).json(botManager.createGroup(data));
  });
  router.patch('/groups/:id/members', (req, res) => {
    const botIds = Array.isArray(req.body?.botIds) ? req.body.botIds : [];
    res.json(botManager.setGroupMembers(req.params.id, botIds));
  });
  router.delete('/groups/:id', (req, res) => res.json(botManager.deleteGroup(req.params.id)));
  router.post('/groups/:id/start', async (req, res) => {
    res.json(await botManager.runGroupAction(req.params.id, (b) => botManager.startBot(b.id)));
  });
  router.post('/groups/:id/stop', async (req, res) => {
    res.json(await botManager.runGroupAction(req.params.id, (b) => botManager.stopBot(b.id)));
  });
  router.post('/groups/:id/movement', async (req, res) => {
    const data = parseBody(movementSchema, req.body);
    res.json(await navigationService.executeGroup(req.params.id, data));
  });

  // Behaviour profiles
  router.get('/profiles', (req, res) => res.json(behaviourService.listProfiles()));
  router.post('/profiles', (req, res) => {
    const data = parseBody(createProfileSchema, req.body);
    res.status(201).json(behaviourService.createProfile(data));
  });
  router.patch('/profiles/:id', (req, res) => {
    const data = parseBody(updateProfileSchema, req.body);
    res.json(behaviourService.updateProfile(req.params.id, data));
  });
  router.post('/profiles/:id/duplicate', (req, res) => {
    res.status(201).json(behaviourService.duplicateProfile(req.params.id, req.body?.name));
  });
  router.delete('/profiles/:id', (req, res) => res.json(behaviourService.deleteProfile(req.params.id)));

  // Tasks & survival queue
  router.get('/tasks', (req, res) => {
    res.json({
      stats: taskQueue.getStats(),
      items: taskQueue.listTasks({
        botId: req.query.botId,
        status: req.query.status,
        limit: req.query.limit,
      }),
    });
  });
  router.post('/tasks', (req, res) => {
    const data = parseBody(createTaskSchema, req.body);
    res.status(201).json(taskQueue.enqueue(data));
  });
  router.post('/tasks/:id/pause', (req, res) => res.json(taskQueue.pauseTask(req.params.id)));
  router.post('/tasks/:id/resume', (req, res) => res.json(taskQueue.resumeTask(req.params.id)));
  router.post('/tasks/:id/cancel', (req, res) => res.json(taskQueue.cancelTask(req.params.id)));

  // Chat automation
  router.get('/chat/rules', (req, res) => res.json({ enabled: chatAutomation.enabled, rules: chatAutomation.listRules() }));
  router.post('/chat/rules', (req, res) => {
    const data = parseBody(createChatRuleSchema, req.body);
    res.status(201).json(chatAutomation.createRule(data));
  });
  router.patch('/chat/rules/:id', (req, res) => {
    const updated = chatAutomation.updateRule(req.params.id, req.body || {});
    if (!updated) throw new NotFoundError('Chat rule not found');
    res.json(updated);
  });
  router.delete('/chat/rules/:id', (req, res) => {
    if (!chatAutomation.deleteRule(req.params.id)) throw new NotFoundError('Chat rule not found');
    res.json({ deleted: true });
  });
  router.post('/chat/toggle', (req, res) => {
    chatAutomation.enabled = Boolean(req.body?.enabled);
    chatAutomation.refreshIntervals();
    res.json({ enabled: chatAutomation.enabled });
  });
  router.get('/chat/history', (req, res) => {
    res.json(chatAutomation.getHistory({ botId: req.query.botId, limit: req.query.limit }));
  });

  // Event automation
  router.get('/events/rules', (req, res) => {
    res.json({ supportedEvents: SUPPORTED_EVENTS, rules: eventAutomation.listRules() });
  });
  router.post('/events/rules', (req, res) => {
    const data = parseBody(createEventRuleSchema, req.body);
    res.status(201).json(eventAutomation.createRule(data));
  });
  router.patch('/events/rules/:id', (req, res) => {
    const updated = eventAutomation.updateRule(req.params.id, req.body || {});
    if (!updated) throw new NotFoundError('Event rule not found');
    res.json(updated);
  });
  router.delete('/events/rules/:id', (req, res) => {
    if (!eventAutomation.deleteRule(req.params.id)) throw new NotFoundError('Event rule not found');
    res.json({ deleted: true });
  });

  // AI advice is optional and advisory only; provider credentials remain server-side.
  router.get('/ai/provider', (req, res) => {
    res.json(aiProvider.getStatus());
  });
  router.post('/ai/advice', async (req, res) => {
    const data = parseBody(aiAdviceSchema, req.body);
    let context = null;
    if (data.botId) {
      const bot = botManager.getBotInstance(data.botId);
      const world = bot.engine.getWorldState();
      const health = bot.engine.getHealth();
      context = {
        edition: bot.edition,
        state: bot.engine.state,
        health: health.health,
        food: health.food,
        dimension: world.dimension,
        biome: world.biome,
        position: world.position,
      };
    }
    res.json(await aiProvider.getAdvice({ question: data.question, context }));
  });

  // Local rule-based AI decisions
  router.get('/ai/decisions', (req, res) => {
    res.json(behaviourAI.getDecisionLogs({ botId: req.query.botId, limit: req.query.limit }));
  });

  // Commands
  router.get('/commands/help', (req, res) => res.json(commandService.getHelp()));
  router.get('/commands/history', (req, res) => res.json(commandService.getHistory(req.query.limit)));
  router.post('/commands', async (req, res) => {
    const data = parseBody(commandSchema, req.body);
    res.json(await commandService.execute(data.command, req.user));
  });

  // Plugins
  router.get('/plugins', (req, res) => res.json(pluginManager.listPlugins()));
  router.post('/plugins/:id/toggle', (req, res) => {
    res.json(pluginManager.setEnabled(req.params.id, req.body?.enabled));
  });
  router.patch('/plugins/:id/config', (req, res) => {
    res.json(pluginManager.updateConfig(req.params.id, req.body?.config || req.body));
  });

  // Scripts
  router.get('/scripts', (req, res) => res.json(scriptEngine.listScripts()));
  router.get('/scripts/runs', (req, res) => res.json(scriptEngine.getRuns({ scriptId: req.query.scriptId, limit: req.query.limit })));
  router.post('/scripts/validate', (req, res) => {
    const errors = scriptEngine.validateCode(req.body?.code || '');
    res.json({ valid: errors.length === 0, errors });
  });
  router.post('/scripts', (req, res) => {
    const data = parseBody(createScriptSchema, req.body);
    res.status(201).json(scriptEngine.createScript(data));
  });
  router.patch('/scripts/:id', (req, res) => {
    const data = parseBody(updateScriptSchema, req.body);
    res.json(scriptEngine.updateScript(req.params.id, data));
  });
  router.delete('/scripts/:id', (req, res) => res.json(scriptEngine.deleteScript(req.params.id)));
  router.post('/scripts/:id/run', async (req, res) => {
    res.json(await scriptEngine.runScript(req.params.id, { botId: req.body?.botId || null, event: req.body?.event || { name: 'manual' } }));
  });

  // Logs & monitoring
  router.get('/logs', (req, res) => {
    const limit = Math.min(300, Math.max(1, Number(req.query.limit) || 100));
    const live = logger.getRecent(limit, {
      level: req.query.level || undefined,
      category: req.query.category || undefined,
      botId: req.query.botId || undefined,
      search: req.query.search || undefined,
    });
    const errors = db.all(
      'SELECT id, bot_id AS botId, source, message, created_at AS createdAt FROM error_logs ORDER BY created_at DESC LIMIT 50'
    );
    res.json({ live, errors });
  });

  router.get('/monitoring', (req, res) => {
    res.json({
      diagnostics: monitor.getDiagnostics(),
      history: monitor.getHistory(Number(req.query.limit) || 60),
    });
  });

  // Database & backups
  router.get('/database/backups', (req, res) => {
    res.json({ health: db.getHealth(), backups: db.listBackups() });
  });
  router.post('/database/backups', (req, res) => {
    res.status(201).json(db.createBackup(req.body?.label || 'manual'));
  });
  router.post('/database/restore', (req, res) => {
    const { fileName } = req.body || {};
    if (!fileName) throw new ValidationError('Backup fileName is required');
    const result = db.restoreBackup(fileName);
    botManager.bots.clear();
    botManager.loadFromDatabase();
    res.json(result);
  });
  router.get('/database/export', (req, res) => {
    res.setHeader('Content-Disposition', 'attachment; filename="ultimate-minecraft-bot-export.json"');
    res.json(db.exportJson());
  });
  router.post('/database/import', (req, res) => {
    const result = db.importJson(req.body);
    botManager.loadFromDatabase();
    chatAutomation.refreshIntervals();
    res.json(result);
  });

  // API keys
  router.get('/api-keys', (req, res) => res.json(auth.listApiKeys()));
  router.post('/api-keys', (req, res) => {
    const { name, scopes } = req.body || {};
    res.status(201).json(auth.createApiKey(name, scopes));
  });
  router.patch('/api-keys/:id', (req, res) => {
    const ok = auth.toggleApiKey(req.params.id, req.body?.enabled);
    if (!ok) throw new NotFoundError('API key not found');
    res.json({ ok: true });
  });
  router.delete('/api-keys/:id', (req, res) => {
    if (!auth.deleteApiKey(req.params.id)) throw new NotFoundError('API key not found');
    res.json({ deleted: true });
  });

  // Settings
  router.get('/settings', (req, res) => {
    res.json({
      host: config.host,
      port: config.port,
      authEnabled: auth.isAuthEnabled(),
      limits: config.limits,
      backup: config.backup,
      defaults: config.defaults,
      saved: db.getAllSettings(),
    });
  });
  router.patch('/settings', (req, res) => {
    const updates = req.body || {};
    for (const [key, val] of Object.entries(updates)) {
      if (key === 'limits' && typeof val === 'object') {
        Object.assign(config.limits, val);
      }
      db.setSetting(key, val);
    }
    res.json({ ok: true, limits: config.limits, saved: db.getAllSettings() });
  });

  return router;
}

module.exports = { createApiRouter };
