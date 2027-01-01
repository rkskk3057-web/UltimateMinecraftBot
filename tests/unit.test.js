'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createLogger } = require('../src/utils/logger');
const { DatabaseManager } = require('../src/database');
const { loadConfig } = require('../src/config');
const { AuthService } = require('../src/security/auth');
const { EventBus, EventAutomationService } = require('../src/events/EventBus');
const { ServerManager } = require('../src/managers/ServerManager');
const { BehaviourService } = require('../src/behaviours/BehaviourService');
const { BotManager } = require('../src/managers/BotManager');
const { NavigationService } = require('../src/navigation/NavigationService');
const { TaskQueue } = require('../src/automation/TaskQueue');
const { ChatAutomation } = require('../src/chat/ChatAutomation');
const { BehaviourAI } = require('../src/ai/BehaviourAI');
const { CommandService } = require('../src/commands/CommandService');
const { PluginManager } = require('../src/plugins/PluginManager');
const { ScriptEngine } = require('../src/scripts/ScriptEngine');

function makeEnv() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'umb-unit-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');
  const backupDir = path.join(tmpDir, 'backups');
  const logger = createLogger({ silent: true });
  const config = loadConfig({ dbPath, backupDir, logDir: tmpDir, silentLogs: true });
  const db = new DatabaseManager({ dbPath, backupDir, logger }).init();
  const eventBus = new EventBus();
  const serverManager = new ServerManager({ db, logger });
  const behaviourService = new BehaviourService({ db, logger });
  const botManager = new BotManager({ db, config, logger, eventBus, serverManager, behaviourService });
  const navigationService = new NavigationService({ botManager, logger });
  const taskQueue = new TaskQueue({ db, botManager, navigationService, eventBus, logger });
  const chatAutomation = new ChatAutomation({ db, botManager, logger });
  const eventAutomation = new EventAutomationService({ db, eventBus, logger });
  const behaviourAI = new BehaviourAI({ db, botManager, navigationService, taskQueue, logger });
  const commandService = new CommandService({ db, botManager, navigationService, logger });
  const scriptEngine = new ScriptEngine({ db, botManager, navigationService, logger, timeoutMs: 400 });
  const pluginManager = new PluginManager({
    db,
    pluginsDir: config.paths.pluginsDir,
    logger,
    commandService,
    taskQueue,
    eventBus,
    botManager,
  });

  return {
    tmpDir,
    db,
    config,
    logger,
    eventBus,
    serverManager,
    behaviourService,
    botManager,
    navigationService,
    taskQueue,
    chatAutomation,
    eventAutomation,
    behaviourAI,
    commandService,
    scriptEngine,
    pluginManager,
    cleanup() {
      chatAutomation.stop();
      db.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

test('Database seeds 15 built-in profiles, supports backup, restore & JSON export/import', () => {
  const env = makeEnv();
  try {
    const profiles = env.behaviourService.listProfiles();
    assert.equal(profiles.length, 15, 'Should seed all 15 built-in behaviour profiles');

    const srv = env.serverManager.createServer({
      name: 'Local Test',
      edition: 'java',
      host: '127.0.0.1',
      port: 25565,
      version: '1.21.4',
      authMode: 'offline',
      software: 'paper',
    });
    assert.ok(srv.id.startsWith('srv_'));

    const backup = env.db.createBackup('unit');
    assert.ok(fs.existsSync(backup.path));
    assert.ok(backup.sizeBytes > 0);

    const exported = env.db.exportJson();
    assert.equal(exported.servers.length, 1);

    env.serverManager.deleteServer(srv.id);
    assert.equal(env.serverManager.listServers().length, 0);

    env.db.importJson(exported);
    assert.equal(env.serverManager.listServers().length, 1);

    env.db.deleteBackup?.();
    const restoreRes = env.db.restoreBackup(backup.fileName);
    assert.equal(restoreRes.restoredFrom, backup.fileName);
    assert.equal(env.serverManager.listServers().length, 1);
  } finally {
    env.cleanup();
  }
});

test('AuthService hashes passwords, verifies sessions, and validates SHA-256 API keys', async () => {
  const env = makeEnv();
  try {
    const auth = new AuthService({ db: env.db, config: { ...env.config, auth: { ...env.config.auth, enabled: true } }, logger: env.logger });
    await auth.createUser({ username: 'tester', password: 'StrongPassword123!' });

    await assert.rejects(() => auth.verifyLogin('tester', 'wrong'));
    const session = await auth.verifyLogin('tester', 'StrongPassword123!');
    assert.ok(session.token);
    assert.equal(auth.verifySession(session.token).username, 'tester');
    auth.logout(session.token);
    assert.equal(auth.verifySession(session.token), null);

    const apiKey = auth.createApiKey('ci-key');
    assert.ok(apiKey.key.startsWith('umb_'));
    const stored = env.db.get('SELECT key_hash FROM api_keys WHERE id = ?', [apiKey.id]);
    assert.notEqual(stored.key_hash, apiKey.key, 'Raw API key must never be stored in plaintext');
    assert.equal(auth.verifyApiKey(apiKey.key).role, 'api');
    auth.toggleApiKey(apiKey.id, false);
    assert.equal(auth.verifyApiKey(apiKey.key), null);
  } finally {
    env.cleanup();
  }
});

test('ScriptEngine runs safe scripts, blocks dangerous globals, and enforces timeouts', async () => {
  const env = makeEnv();
  try {
    const badErrs = env.scriptEngine.validateCode('const fs = require("fs");');
    assert.ok(badErrs.length > 0);
    assert.ok(env.scriptEngine.validateCode('process.exit(1);').length > 0);
    assert.ok(env.scriptEngine.validateCode('eval("1+1")').length > 0);

    const scr = env.scriptEngine.createScript({
      name: 'Safe Calc',
      triggerEvent: 'manual',
      code: 'log("hello", vars.who); return 2 + 2;',
      variables: { who: 'world' },
      enabled: true,
    });
    const run = await env.scriptEngine.runScript(scr.id);
    assert.equal(run.status, 'completed');
    assert.equal(run.output.result, 4);
    assert.deepEqual(run.output.logs, ['hello world']);

    const loopScr = env.scriptEngine.createScript({
      name: 'Infinite Loop',
      triggerEvent: 'manual',
      code: 'while (true) {}',
      enabled: false,
    });
    const loopRun = await env.scriptEngine.runScript(loopScr.id);
    assert.equal(loopRun.status, 'failed');
  } finally {
    env.cleanup();
  }
});

test('PluginManager validates manifests, loads sample plugin, and registers /bot greet', () => {
  const env = makeEnv();
  try {
    assert.ok(env.pluginManager.validateManifest({ id: 'BAD ID' }, 'bad').length > 0);
    const list = env.pluginManager.loadAll();
    const banner = list.find((p) => p.id === 'welcome-banner');
    assert.ok(banner);
    assert.equal(banner.enabled, true);
    assert.equal(banner.error, null);
    assert.ok(env.commandService.getHelp().some((c) => c.command.includes('/bot greet')));
    const disabled = env.pluginManager.setEnabled('welcome-banner', false);
    assert.equal(disabled.enabled, false);
  } finally {
    env.cleanup();
  }
});

test('CommandService, ChatAutomation, EventAutomation, and BotManager limits work', async () => {
  const env = makeEnv();
  try {
    env.config.limits.maxTotalBots = 2;
    const help = await env.commandService.execute('/bot help');
    assert.ok(help.ok && help.result.length >= 10);

    const created = await env.commandService.execute('/bot create java AlphaBot 127.0.0.1 25565 1.21.4');
    assert.equal(created.result.username, 'AlphaBot');

    await env.commandService.execute('/bot create bedrock BetaBot 127.0.0.1 19132 auto');
    assert.throws(() => env.botManager.createBot({ edition: 'java', username: 'GammaBot', host: '127.0.0.1', port: 25565 }));

    const rule = env.chatAutomation.createRule({
      name: 'Ping',
      enabled: true,
      ruleType: 'command_trigger',
      triggerPattern: '!ping',
      matchMode: 'exact',
      responseTemplate: 'Pong {player}!',
      cooldownMs: 5000,
    });
    assert.ok(rule.id);
    assert.equal(env.chatAutomation.matchesPattern('!ping', '!ping', 'exact'), true);
    assert.equal(env.chatAutomation.matchesPattern('hello world', '!ping', 'exact'), false);

    let fired = 0;
    env.eventAutomation.registerActionHandlers({
      log: () => { fired += 1; },
    });
    env.eventAutomation.createRule({
      name: 'Low HP',
      enabled: true,
      eventName: 'healthChanged',
      condition: { health: { lte: 8 } },
      actionType: 'log',
      actionPayload: { message: 'low hp' },
      cooldownMs: 500,
    });
    const bot = env.botManager.getBotInstance(created.result.id);
    await env.eventAutomation.handleEvent('healthChanged', bot, { health: 15 });
    assert.equal(fired, 0);
    await env.eventAutomation.handleEvent('healthChanged', bot, { health: 6 });
    assert.equal(fired, 1);

    env.behaviourAI.recordDecision(bot, 'test_rule', 'wait', 'unit test', 5);
    assert.equal(env.behaviourAI.getDecisionLogs({ botId: bot.id }).length, 1);
  } finally {
    env.cleanup();
  }
});

test('BehaviourAI queues auto-eat once while a matching task is pending', () => {
  const queued = [];
  const bot = {
    id: 'ai-test-bot',
    username: 'AiTestBot',
    automationPaused: false,
    currentActivity: 'active',
    currentTask: null,
    settings: {},
    engine: {
      state: 'online',
      hasCapability: (capability) => capability === 'autoEat',
      getHealth: () => ({ health: 18, food: 8 }),
      getWorldState: () => ({ entities: [] }),
    },
    getBehaviourProfile: () => ({ settings: { autoEat: true, eatThreshold: 12 } }),
  };
  const ai = new BehaviourAI({
    db: { run() {} },
    botManager: { bots: new Map([[bot.id, bot]]) },
    navigationService: { execute: async () => ({ started: true }) },
    taskQueue: {
      enqueue(task) {
        queued.push({ ...task, status: 'queued' });
      },
      listTasks({ botId }) {
        return queued.filter((task) => task.botId === botId);
      },
    },
    logger: createLogger({ silent: true }),
  });

  assert.equal(ai.evaluateBot(bot), 'eat');
  assert.equal(ai.evaluateBot(bot), null);
  assert.equal(queued.length, 1);
});

test('BehaviourAI returns home once after respawn when the profile enables it', () => {
  let homeTrips = 0;
  const bot = {
    id: 'respawn-test-bot',
    username: 'RespawnBot',
    automationPaused: false,
    currentActivity: 'active',
    currentTask: null,
    lastRespawnAt: Date.now(),
    home: { x: 10, y: 64, z: 10 },
    settings: {},
    engine: {
      state: 'online',
      hasCapability: () => false,
      getHealth: () => ({ health: 20, food: 20 }),
      navigationStatus: { active: false },
      getWorldState: () => ({ entities: [] }),
    },
    getBehaviourProfile: () => ({ settings: { returnHomeOnRespawn: true } }),
  };
  const ai = new BehaviourAI({
    db: { run() {} },
    botManager: { bots: new Map([[bot.id, bot]]) },
    navigationService: { execute: async () => { homeTrips += 1; return { started: true }; } },
    taskQueue: { enqueue() {}, listTasks: () => [] },
    logger: createLogger({ silent: true }),
  });

  assert.equal(ai.evaluateBot(bot), 'goHome');
  assert.equal(ai.evaluateBot(bot), null);
  assert.equal(homeTrips, 1);
});

test('BehaviourAI does not enqueue multiple nearby-item collection tasks', () => {
  const queued = [];
  const bot = {
    id: 'collect-test-bot',
    username: 'CollectBot',
    automationPaused: false,
    currentActivity: 'active',
    currentTask: null,
    settings: {},
    engine: {
      state: 'online',
      hasCapability: (capability) => capability === 'itemCollect',
      getHealth: () => ({ health: 20, food: 20 }),
      navigationStatus: { active: false },
      getWorldState: () => ({ entities: [{ name: 'item', distance: 4 }] }),
    },
    getBehaviourProfile: () => ({ settings: { autoCollect: true } }),
  };
  const ai = new BehaviourAI({
    db: { run() {} },
    botManager: { bots: new Map([[bot.id, bot]]) },
    navigationService: { execute: async () => ({ started: true }) },
    taskQueue: {
      enqueue(task) { queued.push({ ...task, status: 'queued' }); },
      listTasks: ({ botId }) => queued.filter((task) => task.botId === botId),
    },
    logger: createLogger({ silent: true }),
  });

  assert.equal(ai.evaluateBot(bot), 'collect');
  assert.equal(ai.evaluateBot(bot), null);
  assert.equal(queued.length, 1);
});
