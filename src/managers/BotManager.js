'use strict';

const { BotInstance } = require('../bots/BotInstance');
const { createId, nowIso } = require('../utils/helpers');
const { NotFoundError, ResourceLimitError, ValidationError, ConflictError } = require('../utils/errors');

class BotManager {
  constructor({ db, config, logger, eventBus, serverManager, behaviourService }) {
    this.db = db;
    this.config = config;
    this.logger = logger;
    this.eventBus = eventBus;
    this.serverManager = serverManager;
    this.behaviourService = behaviourService;
    this.bots = new Map();
    this.connectingCount = 0;
  }

  loadFromDatabase() {
    const rows = this.db.all('SELECT * FROM bots ORDER BY created_at ASC');
    for (const row of rows) {
      if (!this.bots.has(row.id)) {
        const inst = new BotInstance(row, {
          logger: this.logger,
          eventBus: this.eventBus,
          db: this.db,
          config: this.config,
          behaviourService: this.behaviourService,
        });
        this.bots.set(inst.id, inst);
      }
    }
    this.logger.info(`Loaded ${this.bots.size} bot profile(s) from database`, { category: 'bot-manager' });
  }

  assertBotLimits(edition) {
    if (this.bots.size >= this.config.limits.maxTotalBots) {
      throw new ResourceLimitError(`Maximum total bots limit reached (${this.config.limits.maxTotalBots})`);
    }
    const editionCount = [...this.bots.values()].filter((b) => b.edition === edition).length;
    const cap = edition === 'bedrock' ? this.config.limits.maxBedrockBots : this.config.limits.maxJavaBots;
    if (editionCount >= cap) {
      throw new ResourceLimitError(`Maximum ${edition} bots limit reached (${cap})`);
    }
  }

  listBots({ edition, state, search, sort } = {}) {
    let list = [...this.bots.values()].map((b) => b.getSummary());
    if (edition && edition !== 'all') list = list.filter((b) => b.edition === edition);
    if (state && state !== 'all') list = list.filter((b) => b.state === state);
    if (search) {
      const q = String(search).toLowerCase();
      list = list.filter(
        (b) =>
          b.username.toLowerCase().includes(q) ||
          b.host.toLowerCase().includes(q) ||
          b.behaviourName.toLowerCase().includes(q)
      );
    }
    if (sort === 'username') list.sort((a, b) => a.username.localeCompare(b.username));
    else if (sort === 'status') list.sort((a, b) => a.state.localeCompare(b.state));
    else if (sort === 'edition') list.sort((a, b) => a.edition.localeCompare(b.edition));
    else list.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    return list;
  }

  getBotInstance(id) {
    const bot = this.bots.get(id);
    if (!bot) throw new NotFoundError(`Bot "${id}" not found`);
    return bot;
  }

  getBotDetail(id) {
    return this.getBotInstance(id).getDetail();
  }

  createBot(data) {
    this.assertBotLimits(data.edition);

    let host = data.host;
    let port = data.port;
    let version = data.version || 'auto';
    let authMode = data.authMode || 'offline';

    if (data.serverId) {
      const srv = this.serverManager.getServer(data.serverId);
      if (!srv) throw new NotFoundError(`Server "${data.serverId}" not found`);
      if (srv.edition !== data.edition) {
        throw new ValidationError(`Server "${srv.name}" is ${srv.edition} edition, not ${data.edition}`);
      }
      host = host || srv.host;
      port = port || srv.port;
      version = data.version === 'auto' ? srv.version : data.version;
      authMode = data.authMode || srv.authMode;
    }

    if (!host) throw new ValidationError('Server host or serverId is required');
    port = Number(port) || (data.edition === 'bedrock' ? 19132 : 25565);

    const id = createId('bot');
    const now = nowIso();
    const defaultProfile = data.behaviourProfileId || 'prof_afk-bot';

    this.db.run(
      `INSERT INTO bots
       (id, username, edition, server_id, host, port, version, auth_mode, behaviour_profile_id, auto_reconnect, max_reconnect_attempts, home_x, home_y, home_z, settings_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        data.username,
        data.edition,
        data.serverId || null,
        host,
        port,
        version,
        authMode,
        this.behaviourService.getProfile(defaultProfile) ? defaultProfile : null,
        data.autoReconnect === false ? 0 : 1,
        data.maxReconnectAttempts ?? this.config.limits.maxReconnectAttempts,
        data.home?.x ?? null,
        data.home?.y ?? null,
        data.home?.z ?? null,
        JSON.stringify(data.settings || {}),
        now,
        now,
      ]
    );

    const row = this.db.get('SELECT * FROM bots WHERE id = ?', [id]);
    const inst = new BotInstance(row, {
      logger: this.logger,
      eventBus: this.eventBus,
      db: this.db,
      config: this.config,
      behaviourService: this.behaviourService,
    });
    this.bots.set(inst.id, inst);
    this.eventBus.emit('bot:created', inst.getSummary());
    this.logger.info(`Created ${inst.edition} bot "${inst.username}" (${inst.id})`, { category: 'bot-manager', botId: inst.id });
    return inst.getSummary();
  }

  updateBot(id, patch) {
    const inst = this.getBotInstance(id);
    const next = {
      username: patch.username ?? inst.username,
      serverId: patch.serverId !== undefined ? patch.serverId : inst.serverId,
      host: patch.host ?? inst.host,
      port: patch.port ?? inst.port,
      version: patch.version ?? inst.version,
      authMode: patch.authMode ?? inst.authMode,
      behaviourProfileId: patch.behaviourProfileId !== undefined ? patch.behaviourProfileId : inst.behaviourProfileId,
      autoReconnect: patch.autoReconnect ?? inst.autoReconnect,
      maxReconnectAttempts: patch.maxReconnectAttempts ?? inst.maxReconnectAttempts,
      home: patch.home !== undefined ? patch.home : inst.home,
      settings: patch.settings
        ? {
            ...inst.settings,
            ...patch.settings,
            ...(patch.settings.pathfinding
              ? { pathfinding: { ...inst.settings.pathfinding, ...patch.settings.pathfinding } }
              : {}),
          }
        : inst.settings,
    };

    this.db.run(
      `UPDATE bots
       SET username=?, server_id=?, host=?, port=?, version=?, auth_mode=?, behaviour_profile_id=?, auto_reconnect=?, max_reconnect_attempts=?, home_x=?, home_y=?, home_z=?, settings_json=?, updated_at=?
       WHERE id=?`,
      [
        next.username,
        next.serverId || null,
        next.host,
        Number(next.port),
        next.version,
        next.authMode,
        next.behaviourProfileId || null,
        next.autoReconnect ? 1 : 0,
        Number(next.maxReconnectAttempts),
        next.home?.x ?? null,
        next.home?.y ?? null,
        next.home?.z ?? null,
        JSON.stringify(next.settings),
        nowIso(),
        id,
      ]
    );

    const row = this.db.get('SELECT * FROM bots WHERE id = ?', [id]);
    inst.applyRow(row);
    inst.engine.config = {
      id: inst.id,
      username: inst.username,
      host: inst.host,
      port: inst.port,
      version: inst.version,
      authMode: inst.authMode,
      settings: inst.settings,
    };
    if (patch.settings?.pathfinding) {
      inst.engine.updatePathfindingSettings?.(inst.settings.pathfinding);
    }
    this.eventBus.emit('bot:status', inst.getSummary());
    return inst.getSummary();
  }

  async deleteBot(id) {
    const inst = this.getBotInstance(id);
    await inst.stop('Deleted by user');
    this.bots.delete(id);
    this.db.run('DELETE FROM bots WHERE id = ?', [id]);
    this.eventBus.emit('bot:deleted', { id });
    return { deleted: true, id };
  }

  async startBot(id) {
    const inst = this.getBotInstance(id);
    if (this.connectingCount >= this.config.limits.maxConcurrentConnects) {
      throw new ResourceLimitError(
        `Max concurrent connections (${this.config.limits.maxConcurrentConnects}) in progress. Please wait a moment.`
      );
    }
    this.connectingCount += 1;
    try {
      await inst.start();
      return inst.getSummary();
    } finally {
      this.connectingCount = Math.max(0, this.connectingCount - 1);
    }
  }

  async stopBot(id) {
    const inst = this.getBotInstance(id);
    await inst.stop();
    return inst.getSummary();
  }

  async restartBot(id) {
    const inst = this.getBotInstance(id);
    await inst.restart();
    return inst.getSummary();
  }

  async startAll({ edition } = {}) {
    const targets = [...this.bots.values()].filter(
      (b) => (!edition || b.edition === edition) && b.engine.state !== 'online'
    );
    const results = [];
    const concurrency = Math.max(1, this.config.limits.maxConcurrentConnects || 3);
    for (let i = 0; i < targets.length; i += concurrency) {
      const batch = targets.slice(i, i + concurrency);
      const settled = await Promise.allSettled(batch.map((b) => this.startBot(b.id)));
      settled.forEach((res, idx) => {
        results.push({
          id: batch[idx].id,
          username: batch[idx].username,
          ok: res.status === 'fulfilled',
          error: res.status === 'rejected' ? res.reason.message : null,
        });
      });
    }
    return results;
  }

  async stopAll({ edition } = {}) {
    const targets = [...this.bots.values()].filter((b) => !edition || b.edition === edition);
    await Promise.allSettled(targets.map((b) => b.stop('Stop all')));
    return { stopped: targets.length };
  }

  // Group management
  listGroups() {
    const groups = this.db.all('SELECT * FROM bot_groups ORDER BY name ASC');
    return groups.map((g) => {
      const members = this.db.all('SELECT bot_id FROM bot_group_members WHERE group_id = ?', [g.id]).map((m) => m.bot_id);
      return {
        id: g.id,
        name: g.name,
        description: g.description,
        colour: g.colour,
        botIds: members,
        createdAt: g.created_at,
      };
    });
  }

  createGroup(data) {
    if (this.db.get('SELECT id FROM bot_groups WHERE name = ?', [data.name])) {
      throw new ConflictError(`Group "${data.name}" already exists`);
    }
    const id = createId('grp');
    this.db.run(
      'INSERT INTO bot_groups (id, name, description, colour, created_at) VALUES (?, ?, ?, ?, ?)',
      [id, data.name, data.description || '', data.colour || '#22c55e', nowIso()]
    );
    if (Array.isArray(data.botIds)) {
      for (const botId of data.botIds) {
        if (this.bots.has(botId)) {
          this.db.run('INSERT OR IGNORE INTO bot_group_members (group_id, bot_id) VALUES (?, ?)', [id, botId]);
        }
      }
    }
    return this.listGroups().find((g) => g.id === id);
  }

  setGroupMembers(groupId, botIds = []) {
    const group = this.db.get('SELECT id FROM bot_groups WHERE id = ?', [groupId]);
    if (!group) throw new NotFoundError(`Group "${groupId}" not found`);
    this.db.run('DELETE FROM bot_group_members WHERE group_id = ?', [groupId]);
    for (const botId of botIds) {
      if (this.bots.has(botId)) {
        this.db.run('INSERT OR IGNORE INTO bot_group_members (group_id, bot_id) VALUES (?, ?)', [groupId, botId]);
      }
    }
    return this.listGroups().find((g) => g.id === groupId);
  }

  deleteGroup(groupId) {
    const res = this.db.run('DELETE FROM bot_groups WHERE id = ?', [groupId]);
    if (res.changes === 0) throw new NotFoundError(`Group "${groupId}" not found`);
    return { deleted: true, id: groupId };
  }

  async runGroupAction(groupId, fn) {
    const group = this.listGroups().find((g) => g.id === groupId);
    if (!group) throw new NotFoundError(`Group "${groupId}" not found`);
    const settled = await Promise.allSettled(
      group.botIds.filter((id) => this.bots.has(id)).map((id) => fn(this.bots.get(id)))
    );
    return settled.map((res, idx) => ({
      botId: group.botIds[idx],
      ok: res.status === 'fulfilled',
      value: res.status === 'fulfilled' ? res.value : null,
      error: res.status === 'rejected' ? res.reason.message : null,
    }));
  }

  async shutdown() {
    await this.stopAll();
    this.logger.info('All bots stopped cleanly', { category: 'bot-manager' });
  }
}

module.exports = { BotManager };
