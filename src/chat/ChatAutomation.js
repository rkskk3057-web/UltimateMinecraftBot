'use strict';

const { createId, nowIso } = require('../utils/helpers');

class ChatAutomation {
  constructor({ db, botManager, logger }) {
    this.db = db;
    this.botManager = botManager;
    this.logger = logger;
    this.enabled = true;
    this.cooldowns = new Map(); // ruleId:botId:player -> ts
    this.intervalTimers = new Map();
  }

  formatRule(r) {
    return {
      id: r.id,
      name: r.name,
      enabled: Boolean(r.enabled),
      ruleType: r.rule_type,
      triggerPattern: r.trigger_pattern,
      matchMode: r.match_mode,
      responseTemplate: r.response_template,
      playerFilter: r.player_filter || '',
      cooldownMs: r.cooldown_ms,
      botId: r.bot_id || null,
      createdAt: r.created_at,
    };
  }

  listRules() {
    return this.db
      .all('SELECT * FROM chat_rules ORDER BY created_at DESC')
      .map((r) => this.formatRule(r));
  }

  createRule(data) {
    const id = createId('crule');
    this.db.run(
      `INSERT INTO chat_rules (id, name, enabled, rule_type, trigger_pattern, match_mode, response_template, player_filter, cooldown_ms, bot_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        data.name,
        data.enabled ? 1 : 0,
        data.ruleType,
        data.triggerPattern || '',
        data.matchMode || 'contains',
        data.responseTemplate || '',
        data.playerFilter || '',
        Math.max(1000, Number(data.cooldownMs) || 5000),
        data.botId || null,
        nowIso(),
      ]
    );
    this.refreshIntervals();
    return this.formatRule(this.db.get('SELECT * FROM chat_rules WHERE id = ?', [id]));
  }

  updateRule(id, patch) {
    const row = this.db.get('SELECT * FROM chat_rules WHERE id = ?', [id]);
    if (!row) return null;
    const curr = this.formatRule(row);
    const next = {
      name: patch.name ?? curr.name,
      enabled: patch.enabled ?? curr.enabled,
      ruleType: patch.ruleType ?? curr.ruleType,
      triggerPattern: patch.triggerPattern ?? curr.triggerPattern,
      matchMode: patch.matchMode ?? curr.matchMode,
      responseTemplate: patch.responseTemplate ?? curr.responseTemplate,
      playerFilter: patch.playerFilter ?? curr.playerFilter,
      cooldownMs: patch.cooldownMs !== undefined ? Math.max(1000, Number(patch.cooldownMs)) : curr.cooldownMs,
      botId: patch.botId !== undefined ? patch.botId : curr.botId,
    };
    this.db.run(
      `UPDATE chat_rules
       SET name=?, enabled=?, rule_type=?, trigger_pattern=?, match_mode=?, response_template=?, player_filter=?, cooldown_ms=?, bot_id=?
       WHERE id=?`,
      [
        next.name,
        next.enabled ? 1 : 0,
        next.ruleType,
        next.triggerPattern,
        next.matchMode,
        next.responseTemplate,
        next.playerFilter,
        next.cooldownMs,
        next.botId || null,
        id,
      ]
    );
    this.refreshIntervals();
    return this.formatRule(this.db.get('SELECT * FROM chat_rules WHERE id = ?', [id]));
  }

  deleteRule(id) {
    const ok = this.db.run('DELETE FROM chat_rules WHERE id = ?', [id]).changes > 0;
    this.refreshIntervals();
    return ok;
  }

  getHistory({ botId, limit = 100 } = {}) {
    if (botId) {
      return this.db.all(
        'SELECT id, bot_id AS botId, direction, sender, message, created_at AS createdAt FROM chat_history WHERE bot_id = ? ORDER BY created_at DESC LIMIT ?',
        [botId, Math.min(300, Number(limit) || 100)]
      );
    }
    return this.db.all(
      'SELECT id, bot_id AS botId, direction, sender, message, created_at AS createdAt FROM chat_history ORDER BY created_at DESC LIMIT ?',
      [Math.min(300, Number(limit) || 100)]
    );
  }

  matchesPattern(message, pattern, mode) {
    if (!pattern) return false;
    const msg = String(message || '');
    if (mode === 'exact') return msg.trim().toLowerCase() === pattern.trim().toLowerCase();
    if (mode === 'starts_with') return msg.trim().toLowerCase().startsWith(pattern.trim().toLowerCase());
    if (mode === 'regex') {
      try {
        if (pattern.length > 100) return false; // basic ReDoS guard
        return new RegExp(pattern, 'i').test(msg);
      } catch {
        return false;
      }
    }
    return msg.toLowerCase().includes(pattern.toLowerCase());
  }

  renderTemplate(template, vars) {
    return String(template || '').replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : ''));
  }

  isOnCooldown(ruleId, botId, player, cooldownMs) {
    const key = `${ruleId}:${botId}:${player || 'all'}`;
    const prev = this.cooldowns.get(key) || 0;
    if (Date.now() - prev < Math.max(1000, cooldownMs)) return true;
    this.cooldowns.set(key, Date.now());
    return false;
  }

  async handleIncomingChat(bot, { username, message }) {
    if (!this.enabled || bot.automationPaused) return;
    if (!message || username === bot.username) return;

    const rules = this.listRules().filter(
      (r) => r.enabled && (!r.botId || r.botId === bot.id)
    );

    // First check filters
    for (const r of rules.filter((x) => x.ruleType === 'filter')) {
      if (this.matchesPattern(message, r.triggerPattern, r.matchMode)) {
        this.logger.debug(`Filtered chat from ${username} by rule "${r.name}"`, {
          category: 'chat',
          botId: bot.id,
        });
        return;
      }
    }

    for (const r of rules.filter((x) => x.ruleType === 'auto_reply' || x.ruleType === 'command_trigger')) {
      if (r.playerFilter && r.playerFilter.toLowerCase() !== String(username || '').toLowerCase()) continue;
      if (!this.matchesPattern(message, r.triggerPattern, r.matchMode)) continue;
      if (this.isOnCooldown(r.id, bot.id, username, r.cooldownMs)) continue;

      const reply = this.renderTemplate(r.responseTemplate, {
        player: username,
        bot: bot.username,
        edition: bot.edition,
        message,
      });
      if (reply && bot.engine.state === 'online') {
        await bot.sendChat(reply).catch(() => {});
      }
      break; // at most one auto-reply per message to prevent spam loops
    }
  }

  async handlePlayerJoined(bot, { username }) {
    if (!this.enabled || bot.automationPaused || username === bot.username) return;
    const rules = this.listRules().filter(
      (r) => r.enabled && r.ruleType === 'welcome' && (!r.botId || r.botId === bot.id)
    );
    for (const r of rules) {
      if (r.playerFilter && r.playerFilter.toLowerCase() !== String(username || '').toLowerCase()) continue;
      if (this.isOnCooldown(r.id, bot.id, username, r.cooldownMs)) continue;
      const msg = this.renderTemplate(r.responseTemplate, {
        player: username,
        bot: bot.username,
        edition: bot.edition,
      });
      if (msg && bot.engine.state === 'online') {
        setTimeout(() => {
          bot.sendChat(msg).catch(() => {});
        }, 1200).unref?.();
      }
    }
  }

  refreshIntervals() {
    for (const timer of this.intervalTimers.values()) clearInterval(timer);
    this.intervalTimers.clear();
    if (!this.enabled) return;

    const rules = this.listRules().filter((r) => r.enabled && r.ruleType === 'interval' && r.responseTemplate);
    for (const r of rules) {
      // Anti-spam floor: at least 30 seconds for repeating interval messages
      const intervalMs = Math.max(30000, Number(r.cooldownMs) || 60000);
      const timer = setInterval(() => {
        if (!this.enabled) return;
        const targets = r.botId
          ? [this.botManager.bots.get(r.botId)].filter(Boolean)
          : [...this.botManager.bots.values()];
        for (const bot of targets) {
          if (bot.engine.state === 'online' && !bot.automationPaused) {
            const msg = this.renderTemplate(r.responseTemplate, { bot: bot.username, edition: bot.edition });
            bot.sendChat(msg).catch(() => {});
          }
        }
      }, intervalMs);
      timer.unref?.();
      this.intervalTimers.set(r.id, timer);
    }
  }

  stop() {
    for (const timer of this.intervalTimers.values()) clearInterval(timer);
    this.intervalTimers.clear();
  }
}

module.exports = { ChatAutomation };
