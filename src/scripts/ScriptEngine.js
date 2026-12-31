'use strict';

const vm = require('node:vm');
const { createId, nowIso, safeJsonParse } = require('../utils/helpers');
const { NotFoundError, ValidationError } = require('../utils/errors');

const BLOCKED_PATTERNS = [
  /\brequire\s*\(/,
  /\bprocess\b/,
  /\bchild_process\b/,
  /\bglobalThis\b/,
  /\bimport\s*\(/,
  /\beval\s*\(/,
  /\bnew\s+Function\b/,
  /\bfetch\s*\(/,
  /\b__dirname\b/,
  /\b__filename\b/,
];

/**
 * Sandboxed workflow scripting engine using Node's vm module with strict timeout,
 * static token guardrails, and an explicit allowlisted bot API.
 * Note: vm is suitable for accidental/basic untrusted script isolation within this
 * localhost tool; never run arbitrary malicious code from untrusted internet users.
 */
class ScriptEngine {
  constructor({ db, botManager, navigationService, logger, timeoutMs = 2000 }) {
    this.db = db;
    this.botManager = botManager;
    this.navigationService = navigationService;
    this.logger = logger;
    this.timeoutMs = timeoutMs;
  }

  validateCode(code) {
    const errors = [];
    if (!code || typeof code !== 'string') {
      errors.push('Script code must be a non-empty string');
      return errors;
    }
    if (code.length > 50000) {
      errors.push('Script exceeds maximum size of 50KB');
    }
    for (const pat of BLOCKED_PATTERNS) {
      if (pat.test(code)) {
        errors.push(`Blocked unsafe pattern detected: ${pat.source}`);
      }
    }
    // Syntax check wrapped in async function
    try {
      new vm.Script(`(async () => {\n${code}\n})`);
    } catch (err) {
      errors.push(`Syntax error: ${err.message}`);
    }
    return errors;
  }

  format(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      triggerEvent: row.trigger_event,
      code: row.code,
      variables: safeJsonParse(row.variables_json, {}),
      priority: row.priority,
      enabled: Boolean(row.enabled),
      paused: Boolean(row.paused),
      isTemplate: Boolean(row.is_template),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  listScripts() {
    return this.db
      .all('SELECT * FROM scripts ORDER BY is_template ASC, priority DESC, updated_at DESC')
      .map((r) => this.format(r));
  }

  getScript(id) {
    return this.format(this.db.get('SELECT * FROM scripts WHERE id = ?', [id]));
  }

  createScript(data) {
    const errs = this.validateCode(data.code);
    if (errs.length) throw new ValidationError(errs.join('; '), errs);
    const id = createId('scr');
    const now = nowIso();
    this.db.run(
      `INSERT INTO scripts (id, name, description, trigger_event, code, variables_json, priority, enabled, paused, is_template, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      [
        id,
        data.name,
        data.description || '',
        data.triggerEvent || 'manual',
        data.code,
        JSON.stringify(data.variables || {}),
        data.priority ?? 5,
        data.enabled ? 1 : 0,
        data.paused ? 1 : 0,
        now,
        now,
      ]
    );
    return this.getScript(id);
  }

  updateScript(id, patch) {
    const existing = this.getScript(id);
    if (!existing) throw new NotFoundError(`Script "${id}" not found`);
    const nextCode = patch.code !== undefined ? patch.code : existing.code;
    const errs = this.validateCode(nextCode);
    if (errs.length) throw new ValidationError(errs.join('; '), errs);

    const next = {
      name: patch.name ?? existing.name,
      description: patch.description ?? existing.description,
      triggerEvent: patch.triggerEvent ?? existing.triggerEvent,
      code: nextCode,
      variables: patch.variables ?? existing.variables,
      priority: patch.priority ?? existing.priority,
      enabled: patch.enabled ?? existing.enabled,
      paused: patch.paused ?? existing.paused,
    };
    this.db.run(
      `UPDATE scripts SET name=?, description=?, trigger_event=?, code=?, variables_json=?, priority=?, enabled=?, paused=?, updated_at=? WHERE id=?`,
      [
        next.name,
        next.description,
        next.triggerEvent,
        next.code,
        JSON.stringify(next.variables),
        next.priority,
        next.enabled ? 1 : 0,
        next.paused ? 1 : 0,
        nowIso(),
        id,
      ]
    );
    return this.getScript(id);
  }

  deleteScript(id) {
    const existing = this.getScript(id);
    if (!existing) throw new NotFoundError(`Script "${id}" not found`);
    if (existing.isTemplate) throw new ValidationError('Starter templates cannot be deleted');
    this.db.run('DELETE FROM scripts WHERE id = ?', [id]);
    return { deleted: true, id };
  }

  getRuns({ scriptId, limit = 40 } = {}) {
    if (scriptId) {
      return this.db
        .all(
          'SELECT id, script_id AS scriptId, bot_id AS botId, status, output_json, error_message AS errorMessage, duration_ms AS durationMs, created_at AS createdAt FROM script_runs WHERE script_id = ? ORDER BY created_at DESC LIMIT ?',
          [scriptId, Math.min(200, Number(limit) || 40)]
        )
        .map((r) => ({ ...r, output: safeJsonParse(r.output_json, null) }));
    }
    return this.db
      .all(
        'SELECT id, script_id AS scriptId, bot_id AS botId, status, output_json, error_message AS errorMessage, duration_ms AS durationMs, created_at AS createdAt FROM script_runs ORDER BY created_at DESC LIMIT ?',
        [Math.min(200, Number(limit) || 40)]
      )
      .map((r) => ({ ...r, output: safeJsonParse(r.output_json, null) }));
  }

  async runScript(id, { botId = null, event = {} } = {}) {
    const script = this.getScript(id);
    if (!script) throw new NotFoundError(`Script "${id}" not found`);
    if (script.paused) throw new ValidationError(`Script "${script.name}" is paused`);

    const errs = this.validateCode(script.code);
    if (errs.length) throw new ValidationError(errs.join('; '), errs);

    const bot = botId ? this.botManager.getBotInstance(botId) : null;
    const logs = [];
    const start = Date.now();

    const safeBot = bot
      ? Object.freeze({
          id: bot.id,
          username: bot.username,
          edition: bot.edition,
          getStatus: () => bot.getSummary(),
          getWorld: () => bot.engine.getWorldState(),
          getInventory: () => bot.engine.getInventory(),
          chat: (msg) => bot.sendChat(String(msg || '')),
          goto: (x, y, z) => this.navigationService.execute(bot.id, { action: 'goto', x, y, z }),
          goHome: () => this.navigationService.execute(bot.id, { action: 'home' }),
          follow: (target, dist) => this.navigationService.execute(bot.id, { action: 'follow', target, distance: dist }),
          stopMovement: () => this.navigationService.execute(bot.id, { action: 'stop' }),
        })
      : Object.freeze({
          id: null,
          username: 'none',
          edition: 'none',
          getStatus: () => ({ state: 'unbound', username: 'none', edition: 'none' }),
          chat: async () => ({ sent: false, reason: 'No bot bound to script run' }),
          goto: async () => { throw new Error('No bot bound to script run'); },
          goHome: async () => { throw new Error('No bot bound to script run'); },
          follow: async () => { throw new Error('No bot bound to script run'); },
          stopMovement: async () => { throw new Error('No bot bound to script run'); },
        });

    const sandbox = {
      bot: safeBot,
      event: Object.freeze({ ...event }),
      vars: { ...script.variables },
      log: (...args) => {
        const line = args.map((a) => (typeof a === 'object' ? JSON.stringify(a) : String(a))).join(' ');
        logs.push(line);
        this.logger.info(`[script:${script.name}] ${line}`, { category: 'script', botId });
      },
      delay: (ms) => new Promise((r) => setTimeout(r, Math.min(5000, Math.max(0, Number(ms) || 0)))),
      Math,
      JSON,
      Date,
      Number,
      String,
      Boolean,
      Array,
      Object,
    };

    const context = vm.createContext(sandbox, {
      codeGeneration: { strings: false, wasm: false },
    });

    let status = 'completed';
    let result = null;
    let errorMessage = null;

    try {
      const wrapped = `(async () => {\n${script.code}\n})()`;
      const vmScript = new vm.Script(wrapped, { filename: `script-${script.id}.js` });
      const promise = vmScript.runInContext(context, { timeout: this.timeoutMs });
      result = await Promise.race([
        promise,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error(`Script exceeded async timeout (${this.timeoutMs + 4000}ms)`)), this.timeoutMs + 4000)
        ),
      ]);
    } catch (err) {
      status = 'failed';
      errorMessage = err.message;
    }

    const durationMs = Date.now() - start;
    const runId = createId('run');
    const output = { result: result ?? null, logs };
    this.db.run(
      `INSERT INTO script_runs (id, script_id, bot_id, status, output_json, error_message, duration_ms, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [runId, script.id, botId, status, JSON.stringify(output), errorMessage, durationMs, nowIso()]
    );

    return { id: runId, scriptId: script.id, botId, status, output, errorMessage, durationMs };
  }

  async handleEvent(eventName, bot, payload = {}) {
    const scripts = this.listScripts().filter(
      (s) => s.enabled && !s.paused && !s.isTemplate && s.triggerEvent === eventName
    );
    for (const s of scripts) {
      await this.runScript(s.id, { botId: bot?.id || null, event: { name: eventName, ...payload } }).catch(() => {});
    }
  }
}

module.exports = { ScriptEngine };
