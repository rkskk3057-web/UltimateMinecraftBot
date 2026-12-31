'use strict';

const MIGRATIONS = [
  {
    version: 1,
    name: 'initial_schema',
    sql: `
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'admin',
        created_at TEXT NOT NULL,
        last_login_at TEXT
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS api_keys (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        key_hash TEXT UNIQUE NOT NULL,
        key_prefix TEXT NOT NULL,
        scopes_json TEXT NOT NULL DEFAULT '["read","write"]',
        created_at TEXT NOT NULL,
        last_used_at TEXT,
        enabled INTEGER NOT NULL DEFAULT 1
      );

      CREATE TABLE IF NOT EXISTS servers (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        edition TEXT NOT NULL CHECK(edition IN ('java','bedrock')),
        host TEXT NOT NULL,
        port INTEGER NOT NULL,
        version TEXT NOT NULL DEFAULT 'auto',
        auth_mode TEXT NOT NULL DEFAULT 'offline' CHECK(auth_mode IN ('offline','microsoft')),
        software TEXT NOT NULL DEFAULT 'vanilla',
        description TEXT DEFAULT '',
        authorized INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS behaviour_profiles (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        slug TEXT UNIQUE NOT NULL,
        category TEXT NOT NULL DEFAULT 'general',
        description TEXT DEFAULT '',
        is_builtin INTEGER NOT NULL DEFAULT 0,
        settings_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS bots (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        edition TEXT NOT NULL CHECK(edition IN ('java','bedrock')),
        server_id TEXT,
        host TEXT NOT NULL,
        port INTEGER NOT NULL,
        version TEXT NOT NULL DEFAULT 'auto',
        auth_mode TEXT NOT NULL DEFAULT 'offline' CHECK(auth_mode IN ('offline','microsoft')),
        behaviour_profile_id TEXT,
        auto_reconnect INTEGER NOT NULL DEFAULT 1,
        max_reconnect_attempts INTEGER NOT NULL DEFAULT 5,
        home_x REAL,
        home_y REAL,
        home_z REAL,
        settings_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (server_id) REFERENCES servers(id) ON DELETE SET NULL,
        FOREIGN KEY (behaviour_profile_id) REFERENCES behaviour_profiles(id) ON DELETE SET NULL
      );

      CREATE TABLE IF NOT EXISTS bot_groups (
        id TEXT PRIMARY KEY,
        name TEXT UNIQUE NOT NULL,
        description TEXT DEFAULT '',
        colour TEXT DEFAULT '#22c55e',
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS bot_group_members (
        group_id TEXT NOT NULL,
        bot_id TEXT NOT NULL,
        PRIMARY KEY (group_id, bot_id),
        FOREIGN KEY (group_id) REFERENCES bot_groups(id) ON DELETE CASCADE,
        FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        type TEXT NOT NULL,
        label TEXT NOT NULL,
        payload_json TEXT NOT NULL DEFAULT '{}',
        priority INTEGER NOT NULL DEFAULT 5,
        status TEXT NOT NULL DEFAULT 'queued',
        result_json TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL,
        started_at TEXT,
        completed_at TEXT,
        FOREIGN KEY (bot_id) REFERENCES bots(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS chat_history (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        direction TEXT NOT NULL CHECK(direction IN ('in','out','system')),
        sender TEXT NOT NULL,
        message TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS chat_rules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        rule_type TEXT NOT NULL DEFAULT 'auto_reply' CHECK(rule_type IN ('welcome','auto_reply','command_trigger','interval','filter')),
        trigger_pattern TEXT NOT NULL DEFAULT '',
        match_mode TEXT NOT NULL DEFAULT 'contains' CHECK(match_mode IN ('exact','contains','starts_with','regex')),
        response_template TEXT NOT NULL DEFAULT '',
        player_filter TEXT DEFAULT '',
        cooldown_ms INTEGER NOT NULL DEFAULT 5000,
        bot_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS event_rules (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        event_name TEXT NOT NULL,
        condition_json TEXT NOT NULL DEFAULT '{}',
        action_type TEXT NOT NULL,
        action_payload_json TEXT NOT NULL DEFAULT '{}',
        cooldown_ms INTEGER NOT NULL DEFAULT 3000,
        bot_id TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS plugins (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        version TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        config_json TEXT NOT NULL DEFAULT '{}',
        installed_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scripts (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT DEFAULT '',
        trigger_event TEXT NOT NULL DEFAULT 'manual',
        code TEXT NOT NULL,
        variables_json TEXT NOT NULL DEFAULT '{}',
        priority INTEGER NOT NULL DEFAULT 5,
        enabled INTEGER NOT NULL DEFAULT 1,
        paused INTEGER NOT NULL DEFAULT 0,
        is_template INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS script_runs (
        id TEXT PRIMARY KEY,
        script_id TEXT NOT NULL,
        bot_id TEXT,
        status TEXT NOT NULL,
        output_json TEXT,
        error_message TEXT,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (script_id) REFERENCES scripts(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS activity_logs (
        id TEXT PRIMARY KEY,
        level TEXT NOT NULL,
        category TEXT NOT NULL,
        bot_id TEXT,
        message TEXT NOT NULL,
        meta_json TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS error_logs (
        id TEXT PRIMARY KEY,
        bot_id TEXT,
        source TEXT NOT NULL,
        message TEXT NOT NULL,
        stack TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS decision_logs (
        id TEXT PRIMARY KEY,
        bot_id TEXT NOT NULL,
        rule_name TEXT NOT NULL,
        decision TEXT NOT NULL,
        reason TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 5,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS command_history (
        id TEXT PRIMARY KEY,
        command TEXT NOT NULL,
        actor TEXT NOT NULL DEFAULT 'dashboard',
        status TEXT NOT NULL,
        output TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS metrics_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        cpu_percent REAL NOT NULL,
        ram_used_mb REAL NOT NULL,
        ram_total_mb REAL NOT NULL,
        process_rss_mb REAL NOT NULL,
        bots_total INTEGER NOT NULL,
        bots_online INTEGER NOT NULL,
        active_tasks INTEGER NOT NULL,
        avg_latency_ms REAL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_tasks_bot_status ON tasks(bot_id, status);
      CREATE INDEX IF NOT EXISTS idx_chat_bot_time ON chat_history(bot_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_activity_time ON activity_logs(created_at);
      CREATE INDEX IF NOT EXISTS idx_error_bot_time ON error_logs(bot_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_decision_bot_time ON decision_logs(bot_id, created_at);
      CREATE INDEX IF NOT EXISTS idx_metrics_time ON metrics_history(created_at);
    `,
  },
];

module.exports = { MIGRATIONS };
