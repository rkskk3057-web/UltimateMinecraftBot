'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { nowIso, safeJsonParse } = require('../utils/helpers');
const { NotFoundError, ValidationError } = require('../utils/errors');

class PluginManager {
  constructor({ db, pluginsDir, logger, commandService, taskQueue, eventBus, botManager }) {
    this.db = db;
    this.pluginsDir = pluginsDir;
    this.logger = logger;
    this.commandService = commandService;
    this.taskQueue = taskQueue;
    this.eventBus = eventBus;
    this.botManager = botManager;
    this.loaded = new Map(); // id -> { manifest, dir, instance, widgets, enabled, error }
  }

  validateManifest(manifest, folderName) {
    const errors = [];
    if (!manifest || typeof manifest !== 'object') {
      return ['Manifest must be a JSON object'];
    }
    if (!manifest.id || !/^[a-z0-9-]+$/.test(manifest.id)) {
      errors.push('Manifest "id" must be lowercase alphanumeric/hyphen');
    }
    if (!manifest.name || typeof manifest.name !== 'string') {
      errors.push('Manifest "name" is required');
    }
    if (!manifest.version || !/^\d+\.\d+\.\d+/.test(String(manifest.version))) {
      errors.push('Manifest "version" must follow semver (e.g. 1.0.0)');
    }
    if (!manifest.entry || typeof manifest.entry !== 'string') {
      errors.push('Manifest "entry" file is required');
    } else if (manifest.entry.includes('..') || path.isAbsolute(manifest.entry)) {
      errors.push('Manifest "entry" must be a safe relative path inside the plugin directory');
    }
    if (manifest.dependencies && !Array.isArray(manifest.dependencies)) {
      errors.push('Manifest "dependencies" must be an array of plugin IDs or package names');
    }
    if (!folderName) errors.push('Invalid plugin folder');
    return errors;
  }

  checkDependencies(manifest) {
    const missing = [];
    for (const dep of manifest.dependencies || []) {
      try {
        require.resolve(dep);
      } catch {
        if (!this.loaded.has(dep)) missing.push(dep);
      }
    }
    return missing;
  }

  loadAll() {
    fs.mkdirSync(this.pluginsDir, { recursive: true });
    const entries = fs.readdirSync(this.pluginsDir, { withFileTypes: true }).filter((d) => d.isDirectory());

    for (const dirEntry of entries) {
      const dir = path.join(this.pluginsDir, dirEntry.name);
      const manifestPath = path.join(dir, 'plugin.json');
      if (!fs.existsSync(manifestPath)) continue;

      let manifest;
      try {
        manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      } catch (err) {
        this.loaded.set(dirEntry.name, {
          id: dirEntry.name,
          name: dirEntry.name,
          version: '0.0.0',
          description: 'Invalid plugin.json',
          enabled: false,
          error: `JSON parse error: ${err.message}`,
          widgets: [],
        });
        continue;
      }

      const validationErrors = this.validateManifest(manifest, dirEntry.name);
      if (validationErrors.length) {
        this.loaded.set(manifest.id || dirEntry.name, {
          id: manifest.id || dirEntry.name,
          name: manifest.name || dirEntry.name,
          version: manifest.version || '0.0.0',
          description: manifest.description || '',
          enabled: false,
          error: validationErrors.join('; '),
          widgets: [],
        });
        continue;
      }

      const dbRow = this.db.get('SELECT * FROM plugins WHERE id = ?', [manifest.id]);
      const enabled = dbRow ? Boolean(dbRow.enabled) : manifest.enabledByDefault !== false;
      const config = dbRow ? safeJsonParse(dbRow.config_json, {}) : manifest.defaultConfig || {};
      const now = nowIso();

      this.db.run(
        `INSERT INTO plugins (id, name, version, enabled, config_json, installed_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, version=excluded.version, updated_at=excluded.updated_at`,
        [manifest.id, manifest.name, manifest.version, enabled ? 1 : 0, JSON.stringify(config), now, now]
      );

      const entryObj = {
        id: manifest.id,
        name: manifest.name,
        version: manifest.version,
        description: manifest.description || '',
        author: manifest.author || 'Unknown',
        dependencies: manifest.dependencies || [],
        capabilities: manifest.capabilities || [],
        enabled,
        config,
        dir,
        manifest,
        instance: null,
        widgets: [],
        error: null,
      };
      this.loaded.set(manifest.id, entryObj);

      if (enabled) {
        this.activatePlugin(entryObj);
      }
    }

    this.logger.info(`Discovered ${this.loaded.size} plugin(s)`, { category: 'plugins' });
    return this.listPlugins();
  }

  activatePlugin(entry) {
    const missing = this.checkDependencies(entry.manifest);
    if (missing.length) {
      entry.error = `Missing dependencies: ${missing.join(', ')}`;
      entry.enabled = false;
      return;
    }

    const entryPath = path.resolve(entry.dir, entry.manifest.entry);
    if (!entryPath.startsWith(path.resolve(entry.dir))) {
      entry.error = 'Plugin entry escapes plugin directory';
      entry.enabled = false;
      return;
    }

    try {
      delete require.cache[require.resolve(entryPath)];
      const mod = require(entryPath);
      if (typeof mod?.init !== 'function') {
        throw new Error('Plugin entry must export an init(context) function');
      }

      const context = {
        config: entry.config,
        logger: this.logger.child({ category: `plugin:${entry.id}` }),
        botManager: this.botManager,
        eventBus: this.eventBus,
        registerCommand: (name, def) => this.commandService.registerCommand(name, def),
        registerTaskHandler: (type, fn) => this.taskQueue.registerHandler(type, fn),
        registerWidget: (widget) => entry.widgets.push({ ...widget, pluginId: entry.id }),
      };

      entry.widgets = [];
      entry.instance = mod;
      entry.error = null;
      mod.init(context);
      this.logger.info(`Activated plugin "${entry.name}" v${entry.version}`, { category: 'plugins' });
    } catch (err) {
      entry.error = err.message;
      this.logger.error(`Failed to activate plugin "${entry.id}": ${err.message}`, { category: 'plugins' });
    }
  }

  deactivatePlugin(entry) {
    try {
      if (typeof entry.instance?.shutdown === 'function') {
        entry.instance.shutdown();
      }
    } catch (err) {
      this.logger.warn(`Plugin "${entry.id}" shutdown error: ${err.message}`, { category: 'plugins' });
    }
    entry.instance = null;
    entry.widgets = [];
  }

  listPlugins() {
    return [...this.loaded.values()].map((p) => ({
      id: p.id,
      name: p.name,
      version: p.version,
      description: p.description,
      author: p.author || 'Unknown',
      dependencies: p.dependencies || [],
      capabilities: p.capabilities || [],
      enabled: p.enabled,
      config: p.config || {},
      widgets: p.widgets || [],
      error: p.error || null,
    }));
  }

  setEnabled(id, enabled) {
    const entry = this.loaded.get(id);
    if (!entry) throw new NotFoundError(`Plugin "${id}" not found`);
    entry.enabled = Boolean(enabled);
    this.db.run('UPDATE plugins SET enabled = ?, updated_at = ? WHERE id = ?', [entry.enabled ? 1 : 0, nowIso(), id]);
    if (entry.enabled) this.activatePlugin(entry);
    else this.deactivatePlugin(entry);
    return this.listPlugins().find((p) => p.id === id);
  }

  updateConfig(id, config) {
    const entry = this.loaded.get(id);
    if (!entry) throw new NotFoundError(`Plugin "${id}" not found`);
    if (!config || typeof config !== 'object') throw new ValidationError('Config must be a JSON object');
    entry.config = { ...entry.config, ...config };
    this.db.run('UPDATE plugins SET config_json = ?, updated_at = ? WHERE id = ?', [JSON.stringify(entry.config), nowIso(), id]);
    return this.listPlugins().find((p) => p.id === id);
  }
}

module.exports = { PluginManager };
