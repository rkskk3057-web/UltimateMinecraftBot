'use strict';

const { createId, nowIso } = require('../utils/helpers');

/**
 * Local rule-based AI decision engine (no paid APIs required).
 * Evaluates behaviour profile priorities, health, food, proximity, and resource
 * awareness, recording every decision for transparency and debugging.
 */
class BehaviourAI {
  constructor({ db, botManager, navigationService, taskQueue, logger }) {
    this.db = db;
    this.botManager = botManager;
    this.navigationService = navigationService;
    this.taskQueue = taskQueue;
    this.logger = logger;
    this.timer = null;
    this.lastIdleAt = new Map();
    this.lastActionAt = new Map();
    this.handledRespawns = new Map();
    this.externalProvider = null; // Optional future hook for user-supplied AI adapters
  }

  setExternalProvider(provider) {
    this.externalProvider = provider;
  }

  recordDecision(bot, ruleName, decision, reason, priority = 5) {
    const entry = {
      id: createId('dec'),
      botId: bot.id,
      ruleName,
      decision,
      reason,
      priority,
      createdAt: nowIso(),
    };
    try {
      this.db.run(
        `INSERT INTO decision_logs (id, bot_id, rule_name, decision, reason, priority, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [entry.id, entry.botId, entry.ruleName, entry.decision, entry.reason, entry.priority, entry.createdAt]
      );
      this.db.run(
        'DELETE FROM decision_logs WHERE id NOT IN (SELECT id FROM decision_logs ORDER BY created_at DESC LIMIT 300)'
      );
    } catch {
      // non-fatal
    }
    return entry;
  }

  getDecisionLogs({ botId, limit = 50 } = {}) {
    if (botId) {
      return this.db.all(
        'SELECT id, bot_id AS botId, rule_name AS ruleName, decision, reason, priority, created_at AS createdAt FROM decision_logs WHERE bot_id = ? ORDER BY created_at DESC LIMIT ?',
        [botId, Math.min(200, Number(limit) || 50)]
      );
    }
    return this.db.all(
      'SELECT id, bot_id AS botId, rule_name AS ruleName, decision, reason, priority, created_at AS createdAt FROM decision_logs ORDER BY created_at DESC LIMIT ?',
      [Math.min(200, Number(limit) || 50)]
    );
  }

  hasPendingTask(botId, type) {
    return this.taskQueue.listTasks({ botId, limit: 100 }).some((task) =>
      task.type === type && (task.status === 'queued' || task.status === 'running')
    );
  }

  canQueue(botId, type, cooldownMs = 20000) {
    const key = `${botId}:${type}`;
    const last = this.lastActionAt.get(key) || 0;
    return Date.now() - last >= cooldownMs && !this.hasPendingTask(botId, type);
  }

  evaluateBot(bot) {
    if (bot.engine.state !== 'online' || bot.automationPaused) return null;
    const profile = bot.getBehaviourProfile();
    if (!profile) return null;
    const settings = { ...(profile.settings || {}), ...(bot.settings || {}) };
    const health = bot.engine.getHealth();
    const priorities = settings.priorities || {};

    if (
      settings.returnHomeOnRespawn &&
      bot.home &&
      bot.lastRespawnAt &&
      this.handledRespawns.get(bot.id) !== bot.lastRespawnAt
    ) {
      this.handledRespawns.set(bot.id, bot.lastRespawnAt);
      this.recordDecision(bot, 'respawn_recovery', 'goHome', 'Returning to the configured home after respawn', priorities.survive || 10);
      this.navigationService.execute(bot.id, { action: 'home' }).catch((error) => {
        this.logger.warn(`Respawn recovery failed for ${bot.username}: ${error.message}`, { category: 'ai', botId: bot.id });
      });
      return 'goHome';
    }

    // Priority 1: Low-health retreat
    const retreatHp = Number(settings.retreatHealthThreshold ?? 0);
    if (
      retreatHp > 0 &&
      typeof health.health === 'number' &&
      health.health <= retreatHp &&
      bot.home &&
      bot.currentActivity !== 'goto:home' &&
      this.canQueue(bot.id, 'home', 30000)
    ) {
      this.lastActionAt.set(`${bot.id}:home`, Date.now());
      this.recordDecision(
        bot,
        'survival_retreat',
        'goHome',
        `Health (${health.health}) <= threshold (${retreatHp})`,
        priorities.survive || 10
      );
      this.navigationService.execute(bot.id, { action: 'home' }).catch((error) => {
        this.logger.warn(`Low-health retreat failed for ${bot.username}: ${error.message}`, { category: 'ai', botId: bot.id });
      });
      return 'goHome';
    }

    // Priority 2: Auto-eat when hungry (Java only)
    if (
      settings.autoEat &&
      bot.engine.hasCapability('autoEat') &&
      typeof health.food === 'number' &&
      health.food <= Number(settings.eatThreshold ?? 14) &&
      this.canQueue(bot.id, 'eat')
    ) {
      this.lastActionAt.set(`${bot.id}:eat`, Date.now());
      this.recordDecision(
        bot,
        'auto_eat',
        'enqueue:eat',
        `Food (${health.food}) <= threshold (${settings.eatThreshold ?? 14})`,
        priorities.survive || 9
      );
      this.taskQueue.enqueue({
        botId: bot.id,
        type: 'eat',
        label: 'Auto eat food',
        priority: 9,
      });
      return 'eat';
    }

    if (
      settings.autoCollect &&
      bot.engine.hasCapability('itemCollect') &&
      !bot.currentTask &&
      !bot.engine.navigationStatus?.active &&
      this.canQueue(bot.id, 'collect', 30000)
    ) {
      const droppedItem = (bot.engine.getWorldState().entities || []).find(
        (entity) => entity.name === 'item' && Number(entity.distance) <= 8
      );
      if (droppedItem) {
        this.lastActionAt.set(`${bot.id}:collect`, Date.now());
        this.recordDecision(bot, 'auto_collect', 'enqueue:collect', 'A dropped item is visible within 8 blocks', priorities.collect || 5);
        this.taskQueue.enqueue({
          botId: bot.id,
          type: 'collect',
          label: 'Collect nearby dropped item',
          payload: { maxDistance: 8 },
          priority: priorities.collect || 5,
        });
        return 'collect';
      }
    }

    // Priority 3: Anti-idle gentle look motion
    if (settings.antiIdle && bot.currentActivity === 'active') {
      const interval = Math.max(15000, Number(settings.antiIdleIntervalMs) || 45000);
      const last = this.lastIdleAt.get(bot.id) || 0;
      if (Date.now() - last >= interval) {
        this.lastIdleAt.set(bot.id, Date.now());
        const yaw = (Math.random() - 0.5) * 2;
        const pitch = (Math.random() - 0.5) * 0.4;
        this.recordDecision(
          bot,
          'anti_idle',
          'lookAround',
          `Idle interval ${Math.round(interval / 1000)}s elapsed`,
          priorities.rest || 3
        );
        bot.engine.lookAt(yaw, pitch).catch(() => {});
        return 'lookAround';
      }
    }

    return null;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      for (const bot of this.botManager.bots.values()) {
        try {
          this.evaluateBot(bot);
        } catch (err) {
          this.logger.debug(`AI tick error for ${bot.username}: ${err.message}`, {
            category: 'ai',
            botId: bot.id,
          });
        }
      }
    }, 5000);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
}

module.exports = { BehaviourAI };
