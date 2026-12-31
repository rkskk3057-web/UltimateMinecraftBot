'use strict';

const { EventEmitter } = require('node:events');
const { createId, nowIso, safeJsonParse } = require('../utils/helpers');

const SUPPORTED_EVENTS = [
  'playerJoined',
  'playerLeft',
  'chat',
  'spawn',
  'disconnected',
  'botDied',
  'healthChanged',
  'inventoryChanged',
  'nearbyPlayer',
  'nearbyEntity',
  'navigationCompleted',
  'navigationFailed',
  'taskCompleted',
  'taskFailed',
  'kicked',
  'error',
];

class EventBus extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(100);
  }
}

class EventAutomationService {
  constructor({ db, eventBus, logger }) {
    this.db = db;
    this.eventBus = eventBus;
    this.logger = logger;
    this.cooldowns = new Map(); // ruleId:botId -> timestamp
    this.actionHandlers = {};
  }

  registerActionHandlers(handlers = {}) {
    this.actionHandlers = { ...this.actionHandlers, ...handlers };
  }

  listRules() {
    return this.db
      .all('SELECT * FROM event_rules ORDER BY created_at DESC')
      .map((r) => this.formatRule(r));
  }

  formatRule(r) {
    return {
      id: r.id,
      name: r.name,
      enabled: Boolean(r.enabled),
      eventName: r.event_name,
      condition: safeJsonParse(r.condition_json, {}),
      actionType: r.action_type,
      actionPayload: safeJsonParse(r.action_payload_json, {}),
      cooldownMs: r.cooldown_ms,
      botId: r.bot_id || null,
      createdAt: r.created_at,
    };
  }

  createRule(data) {
    const id = createId('erule');
    const createdAt = nowIso();
    this.db.run(
      `INSERT INTO event_rules (id, name, enabled, event_name, condition_json, action_type, action_payload_json, cooldown_ms, bot_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        data.name,
        data.enabled ? 1 : 0,
        data.eventName,
        JSON.stringify(data.condition || {}),
        data.actionType,
        JSON.stringify(data.actionPayload || {}),
        data.cooldownMs ?? 3000,
        data.botId || null,
        createdAt,
      ]
    );
    return this.formatRule(this.db.get('SELECT * FROM event_rules WHERE id = ?', [id]));
  }

  updateRule(id, patch) {
    const existing = this.db.get('SELECT * FROM event_rules WHERE id = ?', [id]);
    if (!existing) return null;
    const curr = this.formatRule(existing);
    const next = {
      name: patch.name ?? curr.name,
      enabled: patch.enabled ?? curr.enabled,
      eventName: patch.eventName ?? curr.eventName,
      condition: patch.condition ?? curr.condition,
      actionType: patch.actionType ?? curr.actionType,
      actionPayload: patch.actionPayload ?? curr.actionPayload,
      cooldownMs: patch.cooldownMs ?? curr.cooldownMs,
      botId: patch.botId !== undefined ? patch.botId : curr.botId,
    };
    this.db.run(
      `UPDATE event_rules
       SET name=?, enabled=?, event_name=?, condition_json=?, action_type=?, action_payload_json=?, cooldown_ms=?, bot_id=?
       WHERE id=?`,
      [
        next.name,
        next.enabled ? 1 : 0,
        next.eventName,
        JSON.stringify(next.condition),
        next.actionType,
        JSON.stringify(next.actionPayload),
        next.cooldownMs,
        next.botId || null,
        id,
      ]
    );
    return this.formatRule(this.db.get('SELECT * FROM event_rules WHERE id = ?', [id]));
  }

  deleteRule(id) {
    return this.db.run('DELETE FROM event_rules WHERE id = ?', [id]).changes > 0;
  }

  matchesCondition(condition, payload) {
    if (!condition || typeof condition !== 'object' || Object.keys(condition).length === 0) return true;
    for (const [key, expected] of Object.entries(condition)) {
      const actual = payload?.[key];
      if (typeof expected === 'object' && expected !== null) {
        if (expected.lte !== undefined && !(Number(actual) <= Number(expected.lte))) return false;
        if (expected.gte !== undefined && !(Number(actual) >= Number(expected.gte))) return false;
        if (expected.contains !== undefined && !String(actual || '').toLowerCase().includes(String(expected.contains).toLowerCase())) return false;
      } else if (actual !== expected) {
        return false;
      }
    }
    return true;
  }

  interpolate(str, vars = {}) {
    return String(str || '').replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : ''));
  }

  async handleEvent(eventName, bot, payload = {}) {
    if (bot?.automationPaused && eventName !== 'spawn' && eventName !== 'disconnected') return;

    const rules = this.db
      .all(
        `SELECT * FROM event_rules WHERE enabled = 1 AND event_name = ? AND (bot_id IS NULL OR bot_id = ?)`,
        [eventName, bot?.id || '']
      )
      .map((r) => this.formatRule(r));

    for (const rule of rules) {
      if (!this.matchesCondition(rule.condition, payload)) continue;
      const key = `${rule.id}:${bot?.id || 'global'}`;
      const lastRun = this.cooldowns.get(key) || 0;
      if (Date.now() - lastRun < rule.cooldownMs) continue;
      this.cooldowns.set(key, Date.now());

      const vars = {
        bot: bot?.username || 'bot',
        edition: bot?.edition || '',
        player: payload?.username || '',
        message: payload?.message || '',
        event: eventName,
      };

      try {
        const handler = this.actionHandlers[rule.actionType];
        if (handler) {
          await handler({ rule, bot, payload, vars, interpolate: (s) => this.interpolate(s, vars) });
        } else {
          this.logger.info(`Event rule "${rule.name}" matched ${eventName} (no handler for ${rule.actionType})`, {
            category: 'events',
            botId: bot?.id || null,
          });
        }
      } catch (err) {
        this.logger.error(`Event rule "${rule.name}" failed: ${err.message}`, {
          category: 'events',
          botId: bot?.id || null,
        });
      }
    }
  }
}

module.exports = { EventBus, EventAutomationService, SUPPORTED_EVENTS };
