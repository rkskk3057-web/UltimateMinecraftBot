'use strict';

const { createId, nowIso, safeJsonParse } = require('../utils/helpers');
const { NotFoundError } = require('../utils/errors');

class TaskQueue {
  constructor({ db, botManager, navigationService, eventBus, logger }) {
    this.db = db;
    this.botManager = botManager;
    this.navigationService = navigationService;
    this.eventBus = eventBus;
    this.logger = logger;
    this.running = new Set(); // botIds currently executing
    this.timer = null;
    this.customHandlers = new Map();
  }

  registerHandler(type, fn) {
    this.customHandlers.set(type, fn);
  }

  format(row) {
    if (!row) return null;
    return {
      id: row.id,
      botId: row.bot_id,
      type: row.type,
      label: row.label,
      payload: safeJsonParse(row.payload_json, {}),
      priority: row.priority,
      status: row.status,
      result: safeJsonParse(row.result_json, null),
      errorMessage: row.error_message || null,
      createdAt: row.created_at,
      startedAt: row.started_at || null,
      completedAt: row.completed_at || null,
    };
  }

  listTasks({ botId, status, limit = 100 } = {}) {
    const clauses = [];
    const params = [];
    if (botId) {
      clauses.push('bot_id = ?');
      params.push(botId);
    }
    if (status && status !== 'all') {
      clauses.push('status = ?');
      params.push(status);
    }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(Math.min(500, Math.max(1, Number(limit) || 100)));
    return this.db
      .all(`SELECT * FROM tasks ${where} ORDER BY priority DESC, created_at DESC LIMIT ?`, params)
      .map((r) => this.format(r));
  }

  getStats() {
    const rows = this.db.all('SELECT status, COUNT(*) AS cnt FROM tasks GROUP BY status');
    const counts = { queued: 0, running: 0, paused: 0, completed: 0, failed: 0, cancelled: 0 };
    for (const r of rows) counts[r.status] = r.cnt;
    return {
      ...counts,
      active: counts.queued + counts.running,
      total: Object.values(counts).reduce((a, b) => a + b, 0),
    };
  }

  enqueue({ botId, type, label, payload = {}, priority = 5 }) {
    this.botManager.getBotInstance(botId); // validates bot exists
    const id = createId('task');
    const now = nowIso();
    this.db.run(
      `INSERT INTO tasks (id, bot_id, type, label, payload_json, priority, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'queued', ?)`,
      [id, botId, type, label || type, JSON.stringify(payload), Number(priority) || 5, now]
    );
    const task = this.format(this.db.get('SELECT * FROM tasks WHERE id = ?', [id]));
    this.eventBus.emit('task:update', task);
    this.tick();
    return task;
  }

  pauseTask(id) {
    const row = this.db.get('SELECT * FROM tasks WHERE id = ?', [id]);
    if (!row) throw new NotFoundError(`Task "${id}" not found`);
    if (row.status !== 'queued') return this.format(row);
    this.db.run("UPDATE tasks SET status = 'paused' WHERE id = ?", [id]);
    const task = this.format(this.db.get('SELECT * FROM tasks WHERE id = ?', [id]));
    this.eventBus.emit('task:update', task);
    return task;
  }

  resumeTask(id) {
    const row = this.db.get('SELECT * FROM tasks WHERE id = ?', [id]);
    if (!row) throw new NotFoundError(`Task "${id}" not found`);
    if (row.status !== 'paused') return this.format(row);
    this.db.run("UPDATE tasks SET status = 'queued' WHERE id = ?", [id]);
    const task = this.format(this.db.get('SELECT * FROM tasks WHERE id = ?', [id]));
    this.eventBus.emit('task:update', task);
    this.tick();
    return task;
  }

  cancelTask(id) {
    const row = this.db.get('SELECT * FROM tasks WHERE id = ?', [id]);
    if (!row) throw new NotFoundError(`Task "${id}" not found`);
    this.db.run("UPDATE tasks SET status = 'cancelled', completed_at = ? WHERE id = ?", [nowIso(), id]);
    const task = this.format(this.db.get('SELECT * FROM tasks WHERE id = ?', [id]));
    this.eventBus.emit('task:update', task);
    return task;
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), 1500);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  tick() {
    const queued = this.db.all(
      "SELECT * FROM tasks WHERE status = 'queued' ORDER BY priority DESC, created_at ASC LIMIT 20"
    );
    for (const row of queued) {
      if (this.running.has(row.bot_id)) continue;
      let bot;
      try {
        bot = this.botManager.getBotInstance(row.bot_id);
      } catch {
        this.db.run("UPDATE tasks SET status='failed', error_message='Bot deleted', completed_at=? WHERE id=?", [
          nowIso(),
          row.id,
        ]);
        continue;
      }
      if (bot.automationPaused || bot.engine.state !== 'online') continue;
      this.executeTask(row, bot);
    }
  }

  async executeTask(row, bot) {
    this.running.add(bot.id);
    const startedAt = nowIso();
    this.db.run("UPDATE tasks SET status = 'running', started_at = ? WHERE id = ?", [startedAt, row.id]);
    bot.currentTask = row.label;
    this.eventBus.emit('task:update', this.format(this.db.get('SELECT * FROM tasks WHERE id = ?', [row.id])));

    const payload = safeJsonParse(row.payload_json, {});
    try {
      const result = await this.dispatch(row.type, bot, payload);
      this.db.run(
        "UPDATE tasks SET status = 'completed', result_json = ?, completed_at = ? WHERE id = ?",
        [JSON.stringify(result ?? { ok: true }), nowIso(), row.id]
      );
      const updated = this.format(this.db.get('SELECT * FROM tasks WHERE id = ?', [row.id]));
      bot.recordActivity(`Task completed: ${row.label}`);
      this.eventBus.emit('task:update', updated);
      this.eventBus.emit('bot:event', { eventName: 'taskCompleted', bot, payload: updated });
    } catch (err) {
      this.db.run(
        "UPDATE tasks SET status = 'failed', error_message = ?, completed_at = ? WHERE id = ?",
        [err.message, nowIso(), row.id]
      );
      const updated = this.format(this.db.get('SELECT * FROM tasks WHERE id = ?', [row.id]));
      bot.recordActivity(`Task failed: ${row.label} (${err.message})`, 'warn');
      this.eventBus.emit('task:update', updated);
      this.eventBus.emit('bot:event', { eventName: 'taskFailed', bot, payload: updated });
    } finally {
      bot.currentTask = null;
      this.running.delete(bot.id);
    }
  }

  async dispatch(type, bot, payload) {
    if (this.customHandlers.has(type)) {
      return this.customHandlers.get(type)(bot, payload);
    }

    switch (type) {
      case 'chat':
        return bot.sendChat(payload.message || '');
      case 'goto':
        return this.navigationService.execute(bot.id, { action: 'goto', ...payload });
      case 'home':
        return this.navigationService.execute(bot.id, { action: 'home' });
      case 'follow':
        return this.navigationService.execute(bot.id, { action: 'follow', ...payload });
      case 'stop':
        return this.navigationService.execute(bot.id, { action: 'stop' });
      case 'eat':
        bot.engine.assertCapability('autoEat');
        return bot.engine.eatFood();
      case 'collect':
        bot.engine.assertCapability('itemCollect');
        return bot.engine.collectNearbyItem(payload.maxDistance || 8);
      case 'craft':
        bot.engine.assertCapability('crafting');
        return bot.engine.craftItem(payload.itemName, payload.count || 1);
      case 'fish':
        bot.engine.assertCapability('fishing');
        return bot.engine.fishOnce();
      case 'inventory_report': {
        const inv = bot.engine.getInventory();
        return {
          usedSlots: inv.items?.length ?? 0,
          categories: inv.categories || {},
          readOnly: Boolean(inv.readOnly),
        };
      }
      case 'wait': {
        const ms = Math.min(30000, Math.max(100, Number(payload.durationMs) || 1000));
        await new Promise((r) => setTimeout(r, ms));
        return { waitedMs: ms };
      }
      default:
        throw new Error(`Unknown task type: ${type}`);
    }
  }
}

module.exports = { TaskQueue };
