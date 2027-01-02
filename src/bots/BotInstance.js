'use strict';

const { JavaEngine } = require('../engines/java/JavaEngine');
const { BedrockEngine } = require('../engines/bedrock/BedrockEngine');
const { nowIso, safeJsonParse } = require('../utils/helpers');

class BotInstance {
  constructor(row, { logger, eventBus, db, config, behaviourService }) {
    this.id = row.id;
    this.logger = logger;
    this.eventBus = eventBus;
    this.db = db;
    this.config = config;
    this.behaviourService = behaviourService;

    this.applyRow(row);

    this.engine = this.createEngine();
    this.automationPaused = false;
    this.currentActivity = 'idle';
    this.currentTask = null;
    this.lastActivityAt = row.updated_at || nowIso();
    this.reconnectAttempts = 0;
    this.reconnectTimer = null;
    this.lastChatSentAt = 0;
    this.lastRespawnAt = 0;
    this.chatLog = [];
    this.errorHistory = [];
    this.activityHistory = [];
    this.attachEngineEvents();
  }

  applyRow(row) {
    this.username = row.username;
    this.edition = row.edition;
    this.serverId = row.server_id || null;
    this.host = row.host;
    this.port = Number(row.port);
    this.version = row.version || 'auto';
    this.authMode = row.auth_mode || 'offline';
    this.behaviourProfileId = row.behaviour_profile_id || null;
    this.autoReconnect = Boolean(row.auto_reconnect);
    this.maxReconnectAttempts = Number(row.max_reconnect_attempts ?? this.config.limits.maxReconnectAttempts);
    this.home =
      row.home_x !== null && row.home_y !== null && row.home_z !== null
        ? { x: Number(row.home_x), y: Number(row.home_y), z: Number(row.home_z) }
        : null;
    this.settings = safeJsonParse(row.settings_json, {});
    this.createdAt = row.created_at;
    this.updatedAt = row.updated_at;
  }

  createEngine() {
    const engineCfg = {
      id: this.id,
      username: this.username,
      host: this.host,
      port: this.port,
      version: this.version,
      authMode: this.authMode,
      settings: this.settings,
    };
    return this.edition === 'bedrock'
      ? new BedrockEngine(engineCfg, this.logger)
      : new JavaEngine(engineCfg, this.logger);
  }

  recordActivity(message, level = 'info') {
    this.lastActivityAt = nowIso();
    const entry = { timestamp: this.lastActivityAt, level, message };
    this.activityHistory.unshift(entry);
    if (this.activityHistory.length > 100) this.activityHistory.pop();
    this.db.recordActivity({ level, category: 'bot', botId: this.id, message });
    this.eventBus.emit('bot:activity', { botId: this.id, entry });
  }

  recordError(err, source = this.edition) {
    const message = err?.message || String(err);
    const entry = { timestamp: nowIso(), source, message };
    this.errorHistory.unshift(entry);
    if (this.errorHistory.length > 50) this.errorHistory.pop();
    this.db.recordError({ botId: this.id, source, message, stack: err?.stack || null });
    this.logger.error(`[${this.username}] ${message}`, { category: 'bot', botId: this.id });
    this.eventBus.emit('bot:error', { botId: this.id, error: entry });
  }

  recordChat(direction, sender, message) {
    const entry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      botId: this.id,
      direction,
      sender,
      message,
      createdAt: nowIso(),
    };
    this.chatLog.unshift(entry);
    if (this.chatLog.length > 200) this.chatLog.pop();
    try {
      this.db.run(
        `INSERT INTO chat_history (id, bot_id, direction, sender, message, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
        [entry.id, this.id, direction, sender, message, entry.createdAt]
      );
    } catch {
      // non-fatal
    }
    this.eventBus.emit('bot:chat', entry);
    return entry;
  }

  attachEngineEvents() {
    this.engine.on('stateChange', ({ state, error, reason }) => {
      this.currentActivity = state === 'online' ? 'active' : state;
      this.lastActivityAt = nowIso();
      this.eventBus.emit('bot:status', this.getSummary());
      if (state === 'online') {
        this.recordActivity(`Connected to ${this.host}:${this.port} (${this.edition})`);
      } else if (state === 'offline' && reason) {
        this.recordActivity(`Disconnected: ${reason}`, 'warn');
      } else if (error) {
        this.recordActivity(`Error state: ${error}`, 'error');
      }
    });

    this.engine.on('spawn', (payload) => {
      this.reconnectAttempts = 0;
      this.currentActivity = this.automationPaused ? 'paused' : 'spawned';
      this.recordActivity(`Spawned at ${JSON.stringify(payload.position || {})}`);
      this.eventBus.emit('bot:event', { eventName: 'spawn', bot: this, payload });
    });

    this.engine.on('respawn', (payload) => {
      this.lastRespawnAt = Date.now();
      this.currentActivity = 'active';
      this.recordActivity('Respawned');
      this.eventBus.emit('bot:event', { eventName: 'respawn', bot: this, payload });
    });

    this.engine.on('chat', (payload) => {
      this.recordChat(payload.self ? 'out' : 'in', payload.username, payload.message);
      if (!payload.self) {
        this.eventBus.emit('bot:event', { eventName: 'chat', bot: this, payload });
      }
    });

    this.engine.on('systemMessage', (payload) => {
      this.recordChat('system', 'server', payload.message);
    });

    this.engine.on('playerJoined', (payload) => {
      this.recordActivity(`Player joined: ${payload.username}`);
      this.eventBus.emit('bot:event', { eventName: 'playerJoined', bot: this, payload });
    });

    this.engine.on('playerLeft', (payload) => {
      this.recordActivity(`Player left: ${payload.username}`);
      this.eventBus.emit('bot:event', { eventName: 'playerLeft', bot: this, payload });
    });

    this.engine.on('healthChanged', (payload) => {
      this.eventBus.emit('bot:status', this.getSummary());
      this.eventBus.emit('bot:event', { eventName: 'healthChanged', bot: this, payload });
    });

    this.engine.on('died', (payload) => {
      this.currentActivity = 'respawning';
      this.recordActivity('Bot died', 'warn');
      this.eventBus.emit('bot:event', { eventName: 'botDied', bot: this, payload });
    });

    this.engine.on('inventoryChanged', (payload) => {
      this.eventBus.emit('bot:event', { eventName: 'inventoryChanged', bot: this, payload });
    });

    this.engine.on('worldTick', () => {
      this.eventBus.emit('bot:radar', {
        botId: this.id,
        edition: this.edition,
        world: this.engine.getWorldState(),
      });
    });

    this.engine.on('nearbyPlayer', (payload) => {
      this.eventBus.emit('bot:event', { eventName: 'nearbyPlayer', bot: this, payload });
    });

    this.engine.on('nearbyEntity', (payload) => {
      this.eventBus.emit('bot:event', { eventName: 'nearbyEntity', bot: this, payload });
    });

    this.engine.on('navigationCompleted', (payload) => {
      this.currentActivity = 'idle';
      this.recordActivity(`Navigation completed at ${JSON.stringify(payload.position || {})}`);
      this.eventBus.emit('bot:event', { eventName: 'navigationCompleted', bot: this, payload });
    });

    this.engine.on('navigationFailed', (payload) => {
      this.currentActivity = 'idle';
      this.recordActivity(`Navigation failed: ${payload.reason}`, 'warn');
      this.eventBus.emit('bot:event', { eventName: 'navigationFailed', bot: this, payload });
    });

    this.engine.on('kicked', (payload) => {
      this.recordActivity(`Kicked: ${payload.reason}`, 'warn');
      this.eventBus.emit('bot:event', { eventName: 'kicked', bot: this, payload });
    });

    this.engine.on('error', (err) => {
      this.recordError(err);
      this.eventBus.emit('bot:event', { eventName: 'error', bot: this, payload: { message: err.message } });
    });

    this.engine.on('disconnected', (payload) => {
      this.eventBus.emit('bot:event', { eventName: 'disconnected', bot: this, payload });
      if (!payload.manual && this.autoReconnect && this.reconnectAttempts < this.maxReconnectAttempts) {
        this.scheduleReconnect();
      }
    });
  }

  scheduleReconnect() {
    this.clearReconnect();
    this.reconnectAttempts += 1;
    const base = this.config.limits.reconnectBaseDelayMs || 4000;
    const delay = Math.min(60000, base * Math.pow(1.5, this.reconnectAttempts - 1));
    this.recordActivity(
      `Scheduling reconnect #${this.reconnectAttempts}/${this.maxReconnectAttempts} in ${Math.round(delay / 1000)}s`,
      'warn'
    );
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.start().catch((err) => this.recordError(err, 'reconnect'));
    }, delay);
    this.reconnectTimer.unref?.();
  }

  clearReconnect() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  async start() {
    this.clearReconnect();
    this.currentActivity = 'connecting';
    this.eventBus.emit('bot:status', this.getSummary());
    return this.engine.connect();
  }

  async stop(reason = 'Stopped by user') {
    this.clearReconnect();
    this.reconnectAttempts = 0;
    this.currentTask = null;
    await this.engine.disconnect(reason);
    this.currentActivity = 'offline';
    this.eventBus.emit('bot:status', this.getSummary());
  }

  async restart() {
    await this.stop('Restarting');
    return this.start();
  }

  pauseAutomation() {
    this.automationPaused = true;
    this.currentActivity = 'paused';
    this.recordActivity('Automation paused');
    this.eventBus.emit('bot:status', this.getSummary());
  }

  resumeAutomation() {
    this.automationPaused = false;
    this.currentActivity = this.engine.state === 'online' ? 'active' : this.engine.state;
    this.recordActivity('Automation resumed');
    this.eventBus.emit('bot:status', this.getSummary());
  }

  async sendChat(message, { bypassInterval = false } = {}) {
    const text = String(message || '').trim().slice(0, this.config.limits.chatMaxLength || 240);
    if (!text) return { sent: false, reason: 'Empty message' };
    const minInterval = this.config.limits.chatMinIntervalMs || 1500;
    const elapsed = Date.now() - this.lastChatSentAt;
    if (!bypassInterval && elapsed < minInterval) {
      return { sent: false, reason: `Rate limited (${minInterval - elapsed}ms remaining)` };
    }
    const res = await this.engine.sendChat(text);
    this.lastChatSentAt = Date.now();
    this.recordChat('out', this.username, text);
    return res;
  }

  getBehaviourProfile() {
    if (!this.behaviourProfileId || !this.behaviourService) return null;
    return this.behaviourService.getProfile(this.behaviourProfileId);
  }

  getSummary() {
    const health = this.engine.getHealth();
    const profile = this.getBehaviourProfile();
    return {
      id: this.id,
      username: this.username,
      edition: this.edition,
      serverId: this.serverId,
      host: this.host,
      port: this.port,
      version: this.version,
      authMode: this.authMode,
      state: this.engine.state,
      automationPaused: this.automationPaused,
      currentActivity: this.currentActivity,
      currentTask: this.currentTask,
      behaviourProfileId: this.behaviourProfileId,
      behaviourName: profile?.name || 'None',
      health: health.health,
      food: health.food,
      latencyMs: this.engine.latencyMs,
      autoReconnect: this.autoReconnect,
      maxReconnectAttempts: this.maxReconnectAttempts,
      reconnectAttempts: this.reconnectAttempts,
      home: this.home,
      lastError: this.engine.lastError,
      connectedAt: this.engine.connectedAt,
      createdAt: this.createdAt,
      lastActivityAt: this.lastActivityAt,
      capabilities: this.engine.getCapabilities(),
    };
  }

  getDetail() {
    const dbChat = this.db
      .all('SELECT id, bot_id AS botId, direction, sender, message, created_at AS createdAt FROM chat_history WHERE bot_id = ? ORDER BY created_at DESC LIMIT 60', [this.id]);
    return {
      ...this.getSummary(),
      settings: this.settings,
      profile: this.getBehaviourProfile(),
      world: this.engine.getWorldState(),
      inventory: this.engine.getInventory(),
      players: this.engine.getPlayers(),
      chatHistory: dbChat,
      activityHistory: this.activityHistory.slice(0, 50),
      errorHistory: this.errorHistory.slice(0, 30),
    };
  }
}

module.exports = { BotInstance };
