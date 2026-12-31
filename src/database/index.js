'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { MIGRATIONS } = require('./schema');
const { BUILTIN_PROFILES } = require('./seedProfiles');
const { createId, nowIso, safeJsonParse } = require('../utils/helpers');
const { getLogger } = require('../utils/logger');

class DatabaseManager {
  constructor({ dbPath, backupDir, backupKeepCount = 12, logger } = {}) {
    this.dbPath = dbPath;
    this.backupDir = backupDir;
    this.backupKeepCount = backupKeepCount;
    this.logger = logger || getLogger();
    this.db = null;
    this.isHealthy = false;
  }

  init() {
    if (this.dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    }
    if (this.backupDir) {
      fs.mkdirSync(this.backupDir, { recursive: true });
    }

    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');

    this.runMigrations();
    this.seedDefaults();
    this.isHealthy = true;
    this.logger.info(`SQLite database initialized (${this.dbPath})`, { category: 'database' });
    return this;
  }

  runMigrations() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const appliedRows = this.db.prepare('SELECT version FROM schema_migrations').all();
    const applied = new Set(appliedRows.map((r) => r.version));

    for (const migration of MIGRATIONS) {
      if (applied.has(migration.version)) continue;
      this.db.exec('BEGIN;');
      try {
        this.db.exec(migration.sql);
        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(migration.version, migration.name, nowIso());
        this.db.exec('COMMIT;');
        this.logger.info(`Applied DB migration v${migration.version}: ${migration.name}`, {
          category: 'database',
        });
      } catch (err) {
        this.db.exec('ROLLBACK;');
        throw err;
      }
    }
  }

  seedDefaults() {
    const now = nowIso();
    const insertProfile = this.db.prepare(`
      INSERT OR IGNORE INTO behaviour_profiles
      (id, name, slug, category, description, is_builtin, settings_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)
    `);

    for (const p of BUILTIN_PROFILES) {
      insertProfile.run(
        `prof_${p.slug}`,
        p.name,
        p.slug,
        p.category,
        p.description,
        JSON.stringify(p.settings),
        now,
        now
      );
    }

    // Seed beginner-friendly script templates if none exist
    const templateCount = this.db.prepare('SELECT COUNT(*) AS cnt FROM scripts WHERE is_template = 1').get();
    if (templateCount.cnt === 0) {
      const insertScript = this.db.prepare(`
        INSERT INTO scripts (id, name, description, trigger_event, code, variables_json, priority, enabled, paused, is_template, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 1, ?, ?)
      `);
      const templates = [
        {
          id: 'tpl_greet_player',
          name: 'Welcome Joining Player',
          description: 'Greets a player gently after a short delay when they join the server.',
          trigger_event: 'playerJoined',
          code: `// Safe sandboxed workflow script\nconst player = event.username || 'friend';\nconst msg = (vars.greeting || 'Welcome, {player}!').replace('{player}', player);\nlog('Greeting ' + player);\nawait delay(1000);\nawait bot.chat(msg);`,
          variables: { greeting: 'Welcome to the server, {player}!' },
        },
        {
          id: 'tpl_low_health_alert',
          name: 'Low Health Retreat Alert',
          description: 'Logs a warning and sends the bot home when health drops below threshold.',
          trigger_event: 'healthChanged',
          code: `// Checks health threshold and returns home safely\nconst minHp = Number(vars.minHealth || 8);\nif (event.health !== undefined && event.health <= minHp) {\n  log('Low health detected: ' + event.health);\n  await bot.stopMovement();\n  await bot.goHome();\n}`,
          variables: { minHealth: 8 },
        },
        {
          id: 'tpl_status_report',
          name: 'Position Status Report',
          description: 'Logs the bot position, edition, and current status.',
          trigger_event: 'manual',
          code: `const status = bot.getStatus();\nlog('Bot ' + status.username + ' (' + status.edition + ') status: ' + status.state);\nreturn status;`,
          variables: {},
        },
      ];
      for (const t of templates) {
        insertScript.run(
          t.id,
          t.name,
          t.description,
          t.trigger_event,
          t.code,
          JSON.stringify(t.variables),
          5,
          now,
          now
        );
      }
    }

    // Seed default chat & event rule examples (disabled by default until user enables)
    const chatCount = this.db.prepare('SELECT COUNT(*) AS cnt FROM chat_rules').get();
    if (chatCount.cnt === 0) {
      this.db
        .prepare(`
          INSERT INTO chat_rules (id, name, enabled, rule_type, trigger_pattern, match_mode, response_template, player_filter, cooldown_ms, bot_id, created_at)
          VALUES (?, ?, 0, ?, ?, ?, ?, '', ?, NULL, ?)
        `)
        .run(
          'crule_welcome_default',
          'Welcome Template',
          'welcome',
          '',
          'contains',
          'Welcome, {player}! Type !help for commands.',
          10000,
          now
        );
      this.db
        .prepare(`
          INSERT INTO chat_rules (id, name, enabled, rule_type, trigger_pattern, match_mode, response_template, player_filter, cooldown_ms, bot_id, created_at)
          VALUES (?, ?, 0, ?, ?, ?, ?, '', ?, NULL, ?)
        `)
        .run(
          'crule_ping_default',
          'Ping Reply',
          'command_trigger',
          '!ping',
          'exact',
          'Pong! Bot {bot} is online.',
          5000,
          now
        );
    }

    const eventCount = this.db.prepare('SELECT COUNT(*) AS cnt FROM event_rules').get();
    if (eventCount.cnt === 0) {
      this.db
        .prepare(`
          INSERT INTO event_rules (id, name, enabled, event_name, condition_json, action_type, action_payload_json, cooldown_ms, bot_id, created_at)
          VALUES (?, ?, 1, 'botDied', '{}', 'log', ?, 2000, NULL, ?)
        `)
        .run(
          'erule_log_death',
          'Log Bot Death',
          JSON.stringify({ level: 'warn', message: 'Bot {bot} died — awaiting respawn.' }),
          now
        );
    }
  }

  // Generic helpers
  get(sql, params = []) {
    return this.db.prepare(sql).get(...params);
  }

  all(sql, params = []) {
    return this.db.prepare(sql).all(...params);
  }

  run(sql, params = []) {
    return this.db.prepare(sql).run(...params);
  }

  getSetting(key, fallback = null) {
    const row = this.get('SELECT value_json FROM settings WHERE key = ?', [key]);
    return row ? safeJsonParse(row.value_json, fallback) : fallback;
  }

  setSetting(key, value) {
    this.run(
      `INSERT INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`,
      [key, JSON.stringify(value), nowIso()]
    );
  }

  getAllSettings() {
    const rows = this.all('SELECT key, value_json FROM settings');
    const out = {};
    for (const r of rows) out[r.key] = safeJsonParse(r.value_json, null);
    return out;
  }

  getHealth() {
    try {
      const check = this.get('SELECT 1 AS ok');
      const tables = this.all("SELECT name FROM sqlite_master WHERE type='table'").length;
      const migrations = this.all('SELECT version, name, applied_at FROM schema_migrations ORDER BY version');
      let sizeBytes = 0;
      if (this.dbPath !== ':memory:' && fs.existsSync(this.dbPath)) {
        sizeBytes = fs.statSync(this.dbPath).size;
      }
      return {
        healthy: check?.ok === 1,
        path: this.dbPath,
        sizeBytes,
        tables,
        migrations,
      };
    } catch (err) {
      this.isHealthy = false;
      return { healthy: false, error: err.message };
    }
  }

  createBackup(label = 'manual') {
    if (this.dbPath === ':memory:') {
      throw new Error('Cannot create file backup for an in-memory database');
    }
    fs.mkdirSync(this.backupDir, { recursive: true });
    const safeLabel = String(label || 'manual').replace(/[^a-zA-Z0-9_-]/g, '');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const fileName = `platform-${safeLabel}-${stamp}.sqlite`;
    const targetPath = path.join(this.backupDir, fileName);
    // SQLite VACUUM INTO creates a clean, consistent single-file snapshot even under WAL
    const escaped = targetPath.replace(/'/g, "''");
    this.db.exec(`VACUUM INTO '${escaped}';`);
    this.pruneBackups();
    const stat = fs.statSync(targetPath);
    this.logger.info(`Created database backup: ${fileName}`, { category: 'database' });
    return {
      fileName,
      path: targetPath,
      sizeBytes: stat.size,
      createdAt: stat.mtime.toISOString(),
    };
  }

  listBackups() {
    if (!this.backupDir || !fs.existsSync(this.backupDir)) return [];
    return fs
      .readdirSync(this.backupDir)
      .filter((f) => f.endsWith('.sqlite'))
      .map((fileName) => {
        const full = path.join(this.backupDir, fileName);
        const stat = fs.statSync(full);
        return {
          fileName,
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  }

  pruneBackups() {
    const backups = this.listBackups();
    if (backups.length <= this.backupKeepCount) return;
    for (const old of backups.slice(this.backupKeepCount)) {
      try {
        fs.unlinkSync(path.join(this.backupDir, old.fileName));
      } catch {
        // ignore unlink errors
      }
    }
  }

  restoreBackup(fileName) {
    if (this.dbPath === ':memory:') {
      throw new Error('Cannot restore file backup into in-memory database');
    }
    const cleanName = path.basename(String(fileName || ''));
    if (!cleanName.endsWith('.sqlite')) {
      throw new Error('Invalid backup filename');
    }
    const sourcePath = path.join(this.backupDir, cleanName);
    if (!fs.existsSync(sourcePath)) {
      throw new Error(`Backup not found: ${cleanName}`);
    }
    // Validate snapshot opens cleanly
    const verifyDb = new DatabaseSync(sourcePath, { readOnly: true });
    verifyDb.prepare('SELECT 1').get();
    verifyDb.close();

    // Save safety copy before replacing
    this.createBackup('pre-restore');
    this.db.close();
    for (const suffix of ['-wal', '-shm']) {
      if (fs.existsSync(this.dbPath + suffix)) {
        fs.unlinkSync(this.dbPath + suffix);
      }
    }
    fs.copyFileSync(sourcePath, this.dbPath);
    this.init();
    this.logger.warn(`Database restored from backup: ${cleanName}`, { category: 'database' });
    return { restoredFrom: cleanName };
  }

  exportJson() {
    return {
      exportedAt: nowIso(),
      version: 1,
      servers: this.all('SELECT * FROM servers'),
      behaviour_profiles: this.all('SELECT * FROM behaviour_profiles'),
      bots: this.all('SELECT * FROM bots'),
      bot_groups: this.all('SELECT * FROM bot_groups'),
      bot_group_members: this.all('SELECT * FROM bot_group_members'),
      chat_rules: this.all('SELECT * FROM chat_rules'),
      event_rules: this.all('SELECT * FROM event_rules'),
      scripts: this.all('SELECT * FROM scripts'),
      settings: this.all('SELECT * FROM settings'),
    };
  }

  importJson(payload = {}) {
    if (!payload || typeof payload !== 'object') {
      throw new Error('Invalid import payload');
    }
    const counts = {};
    this.db.exec('BEGIN;');
    try {
      const importTable = (table, rows, cols) => {
        if (!Array.isArray(rows) || !rows.length) {
          counts[table] = 0;
          return;
        }
        const placeholders = cols.map(() => '?').join(', ');
        const stmt = this.db.prepare(
          `INSERT OR REPLACE INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`
        );
        for (const r of rows) {
          stmt.run(...cols.map((c) => (r[c] === undefined ? null : r[c])));
        }
        counts[table] = rows.length;
      };

      importTable('servers', payload.servers, [
        'id', 'name', 'edition', 'host', 'port', 'version', 'auth_mode',
        'software', 'description', 'authorized', 'created_at', 'updated_at',
      ]);
      importTable('behaviour_profiles', payload.behaviour_profiles, [
        'id', 'name', 'slug', 'category', 'description', 'is_builtin',
        'settings_json', 'created_at', 'updated_at',
      ]);
      importTable('bots', payload.bots, [
        'id', 'username', 'edition', 'server_id', 'host', 'port', 'version',
        'auth_mode', 'behaviour_profile_id', 'auto_reconnect',
        'max_reconnect_attempts', 'home_x', 'home_y', 'home_z',
        'settings_json', 'created_at', 'updated_at',
      ]);
      importTable('bot_groups', payload.bot_groups, [
        'id', 'name', 'description', 'colour', 'created_at',
      ]);
      importTable('bot_group_members', payload.bot_group_members, ['group_id', 'bot_id']);
      importTable('chat_rules', payload.chat_rules, [
        'id', 'name', 'enabled', 'rule_type', 'trigger_pattern', 'match_mode',
        'response_template', 'player_filter', 'cooldown_ms', 'bot_id', 'created_at',
      ]);
      importTable('event_rules', payload.event_rules, [
        'id', 'name', 'enabled', 'event_name', 'condition_json',
        'action_type', 'action_payload_json', 'cooldown_ms', 'bot_id', 'created_at',
      ]);
      importTable('scripts', payload.scripts, [
        'id', 'name', 'description', 'trigger_event', 'code', 'variables_json',
        'priority', 'enabled', 'paused', 'is_template', 'created_at', 'updated_at',
      ]);
      importTable('settings', payload.settings, ['key', 'value_json', 'updated_at']);

      this.db.exec('COMMIT;');
      this.logger.info(`Imported JSON configuration`, { category: 'database', meta: counts });
      return { counts };
    } catch (err) {
      this.db.exec('ROLLBACK;');
      throw err;
    }
  }

  recordActivity({ level = 'info', category = 'system', botId = null, message, meta = null }) {
    try {
      this.run(
        `INSERT INTO activity_logs (id, level, category, bot_id, message, meta_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [createId('act'), level, category, botId, String(message), meta ? JSON.stringify(meta) : null, nowIso()]
      );
    } catch {
      // avoid recursive logging failures
    }
  }

  recordError({ botId = null, source = 'system', message, stack = null }) {
    try {
      this.run(
        `INSERT INTO error_logs (id, bot_id, source, message, stack, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [createId('err'), botId, source, String(message), stack ? String(stack).slice(0, 4000) : null, nowIso()]
      );
    } catch {
      // ignore
    }
  }

  close() {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // ignore
      }
      this.db = null;
      this.isHealthy = false;
    }
  }
}

module.exports = { DatabaseManager };
