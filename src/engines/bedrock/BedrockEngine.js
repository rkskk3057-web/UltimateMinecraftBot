'use strict';

const { BaseEngine } = require('../BaseEngine');
const { BEDROCK_CAPABILITIES } = require('./info');
const { loadBedrockProtocol } = require('./loadProtocol');
const { distance3D, roundPos } = require('../../utils/helpers');

const DIMENSION_MAP = {
  0: 'overworld',
  1: 'the_nether',
  2: 'the_end',
};

/**
 * Independent Bedrock Edition engine backed by bedrock-protocol.
 * Does NOT use Mineflayer and honestly exposes only supported packet-level features.
 */
class BedrockEngine extends BaseEngine {
  constructor(botConfig, logger) {
    super('bedrock', botConfig, logger);
    this.client = null;
    this.runtimeEntityId = null;
    this.position = null;
    this.yaw = 0;
    this.pitch = 0;
    this.dimension = null;
    this.tick = 0n;
    this.players = new Map(); // uuid/name -> info
    this.entities = new Map(); // runtime_id -> info
    this.inventoryItems = [];
    this.health = null;
    this.food = null;
    this.moveTimer = null;
    this.activeMovements = new Set();
    this.navTarget = null;
    this.followTarget = null;
    this.manualDisconnect = false;
    this.pingTimer = null;
    this.negotiatedVersion = null;
    this.lastRadarEmitAt = 0;
  }

  getCapabilities() {
    return { ...BEDROCK_CAPABILITIES };
  }

  async connect() {
    if (this.client && (this.state === 'online' || this.state === 'connecting')) {
      return this.getDiagnostics();
    }

    const bp = loadBedrockProtocol();
    this.manualDisconnect = false;
    this.state = 'connecting';
    this.lastError = null;
    this.emit('stateChange', { state: this.state });

    const options = {
      host: this.config.host,
      port: Number(this.config.port) || 19132,
      username: this.config.username,
      offline: this.config.authMode !== 'microsoft',
      skipPing: Boolean(this.config.version && this.config.version !== 'auto'),
      ...(this.config.version && this.config.version !== 'auto'
        ? { version: this.config.version }
        : {}),
      connectTimeout: 20000,
    };

    this.logger?.info(
      `Connecting Bedrock bot "${options.username}" to ${options.host}:${options.port} (version=${options.version || 'auto'}, offline=${options.offline})`,
      { category: 'bedrock-engine', botId: this.config.id }
    );

    return new Promise((resolve, reject) => {
      let settled = false;
      const settleOk = () => {
        if (settled) return;
        settled = true;
        resolve(this.getDiagnostics());
      };
      const settleErr = (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      };

      const timeout = setTimeout(() => {
        if (!settled && this.state === 'connecting') {
          const err = new Error(`Bedrock connection timed out to ${options.host}:${options.port}`);
          this.lastError = err.message;
          this.state = 'error';
          if (this.listenerCount('error') > 0) this.emit('error', err);
          this.emit('stateChange', { state: this.state, error: err.message });
          this.cleanupClient();
          settleErr(err);
        }
      }, 25000);

      try {
        const client = bp.createClient(options);
        this.client = client;

        client.on('start_game', (packet) => {
          const rawId = packet.runtime_entity_id ?? packet.entity_id ?? null;
          this.runtimeEntityId = rawId !== null ? Number(rawId) : null;
          if (packet.player_position) {
            this.position = {
              x: Number(packet.player_position.x) || 0,
              y: Number(packet.player_position.y) || 0,
              z: Number(packet.player_position.z) || 0,
            };
          }
          if (packet.rotation) {
            this.pitch = Number(packet.rotation.x) || 0;
            this.yaw = Number(packet.rotation.y) || 0;
          }
          if (packet.dimension !== undefined) {
            this.dimension = DIMENSION_MAP[packet.dimension] || String(packet.dimension);
          }
          this.negotiatedVersion = client.version || options.version || 'auto';
        });

        client.on('spawn', () => {
          clearTimeout(timeout);
          this.state = 'online';
          this.connectedAt = new Date().toISOString();
          this.latencyMs = 0;
          this.negotiatedVersion = this.negotiatedVersion || client.version || options.version || 'auto';
          this.startMovementLoop();
          this.startPingProbe(bp, options);
          this.emit('stateChange', { state: this.state });
          this.emit('spawn', {
            position: roundPos(this.position),
            version: this.negotiatedVersion,
            dimension: this.dimension,
          });
          settleOk();
        });

        // Also handle servers sending play_status player_spawn directly
        client.on('play_status', (packet) => {
          if (packet?.status === 'player_spawn' && this.state === 'connecting') {
            clearTimeout(timeout);
            this.state = 'online';
            this.connectedAt = new Date().toISOString();
            this.negotiatedVersion = this.negotiatedVersion || client.version || options.version || 'auto';
            this.startMovementLoop();
            this.startPingProbe(bp, options);
            this.emit('stateChange', { state: this.state });
            this.emit('spawn', {
              position: roundPos(this.position),
              version: this.negotiatedVersion,
              dimension: this.dimension,
            });
            settleOk();
          }
        });

        client.on('text', (packet) => {
          const message = packet?.message || '';
          const username = packet?.source_name || 'server';
          if (!message) return;
          if (packet?.type === 'chat' || packet?.type === 'whisper') {
            this.emit('chat', {
              username,
              message,
              self: username === this.config.username,
            });
          } else {
            this.emit('systemMessage', { message });
          }
        });

        client.on('player_list', (packet) => {
          const records = packet?.records?.records || [];
          const type = packet?.records?.type;
          for (const r of records) {
            if (type === 'add' && r.username) {
              const isNew = !this.players.has(r.uuid);
              this.players.set(r.uuid || r.username, {
                uuid: r.uuid || null,
                username: r.username,
                entityId: r.entity_unique_id ?? null,
                position: null,
              });
              if (isNew && r.username !== this.config.username) {
                this.emit('playerJoined', { username: r.username, uuid: r.uuid || null });
              }
            } else if (type === 'remove') {
              const existing = this.players.get(r.uuid);
              if (existing) {
                this.players.delete(r.uuid);
                this.emit('playerLeft', { username: existing.username, uuid: r.uuid || null });
              }
            }
          }
        });

        client.on('add_player', (packet) => {
          const pos = packet.position
            ? { x: Number(packet.position.x), y: Number(packet.position.y), z: Number(packet.position.z) }
            : null;
          this.entities.set(String(packet.runtime_id), {
            id: String(packet.runtime_id),
            name: packet.username || 'player',
            type: 'player',
            position: pos,
          });
          if (packet.uuid && this.players.has(packet.uuid)) {
            this.players.get(packet.uuid).position = pos;
          }
          if (pos && this.position) {
            const dist = distance3D(this.position, pos);
            if (dist <= 24) {
              this.emit('nearbyPlayer', {
                username: packet.username || 'player',
                distance: Number(dist.toFixed(1)),
                position: roundPos(pos),
              });
            }
          }
        });

        client.on('add_entity', (packet) => {
          const pos = packet.position
            ? { x: Number(packet.position.x), y: Number(packet.position.y), z: Number(packet.position.z) }
            : null;
          const entity = {
            id: String(packet.runtime_id),
            name: packet.entity_type || 'entity',
            type: 'mob',
            position: pos,
          };
          this.entities.set(entity.id, entity);
          if (pos && this.position) {
            const dist = distance3D(this.position, pos);
            if (dist <= 24) {
              this.emit('nearbyEntity', {
                name: entity.name,
                type: entity.type,
                distance: Number(dist.toFixed(1)),
                position: roundPos(pos),
              });
            }
          }
        });

        client.on('move_entity_absolute', (packet) => {
          const ent = this.entities.get(String(packet.runtime_entity_id));
          if (ent && packet.position) {
            ent.position = {
              x: Number(packet.position.x),
              y: Number(packet.position.y),
              z: Number(packet.position.z),
            };
          }
        });

        client.on('remove_entity', (packet) => {
          this.entities.delete(String(packet.entity_id_self ?? packet.runtime_entity_id));
        });

        client.on('inventory_content', (packet) => {
          const items = (packet?.input || [])
            .map((slotItem, slot) => {
              if (!slotItem || !slotItem.network_id) return null;
              return {
                slot,
                networkId: slotItem.network_id,
                name: `item_${slotItem.network_id}`,
                displayName: `Item #${slotItem.network_id}`,
                count: slotItem.count || 1,
                category: 'unknown',
                durabilityPercent: null,
              };
            })
            .filter(Boolean);
          this.inventoryItems = items;
          this.emit('inventoryChanged', { count: items.length, items });
        });

        client.on('set_health', (packet) => {
          if (typeof packet?.health === 'number') {
            const prev = this.health;
            this.health = packet.health;
            if (prev !== packet.health) {
              this.emit('healthChanged', { health: this.health, food: this.food, saturation: null });
            }
            if (this.health <= 0) {
              this.emit('died', { position: roundPos(this.position) });
            }
          }
        });

        client.on('move_player', (packet) => {
          if (this.runtimeEntityId !== null && String(packet.runtime_id) === String(this.runtimeEntityId) && packet.position) {
            this.position = {
              x: Number(packet.position.x),
              y: Number(packet.position.y),
              z: Number(packet.position.z),
            };
          }
        });

        client.on('kick', (packet) => {
          const msg = packet?.message || 'Kicked from Bedrock server';
          this.lastError = `Kicked: ${msg}`;
          this.emit('kicked', { reason: msg });
        });

        client.on('error', (err) => {
          clearTimeout(timeout);
          this.lastError = err.message;
          this.emit('error', err);
          if (!settled) {
            this.state = 'error';
            this.emit('stateChange', { state: this.state, error: err.message });
            settleErr(err);
          }
        });

        client.on('close', () => {
          clearTimeout(timeout);
          this.stopTimers();
          this.client = null;
          this.state = 'offline';
          this.connectedAt = null;
          this.navTarget = null;
          this.followTarget = null;
          this.emit('stateChange', { state: this.state, reason: 'closed' });
          this.emit('disconnected', { reason: 'closed', manual: this.manualDisconnect });
          if (!settled) settleErr(new Error('Bedrock connection closed before spawn'));
        });
      } catch (err) {
        clearTimeout(timeout);
        this.lastError = err.message;
        this.state = 'error';
        this.emit('stateChange', { state: this.state, error: err.message });
        settleErr(err);
      }
    });
  }

  startPingProbe(bp, options) {
    if (this.pingTimer) clearInterval(this.pingTimer);
    this.pingTimer = setInterval(async () => {
      if (this.state !== 'online') return;
      try {
        const t0 = Date.now();
        await bp.ping({ host: options.host, port: options.port });
        this.latencyMs = Date.now() - t0;
      } catch {
        // leave previous latency
      }
    }, 10000);
    this.pingTimer.unref?.();
  }

  startMovementLoop() {
    if (this.moveTimer) clearInterval(this.moveTimer);
    this.moveTimer = setInterval(() => {
      if (this.state !== 'online' || !this.client || !this.position || this.runtimeEntityId === null) return;

      let dx = 0;
      let dy = 0;
      let dz = 0;
      const speed = this.activeMovements.has('sprint') ? 0.28 : 0.2;
      const yawRad = (this.yaw * Math.PI) / 180;

      if (this.followTarget) {
        const target = [...this.entities.values()].find((e) => e.name === this.followTarget && e.position);
        if (target) {
          this.navTarget = { ...target.position };
        }
      }

      if (this.navTarget) {
        const tx = this.navTarget.x - this.position.x;
        const ty = this.navTarget.y - this.position.y;
        const tz = this.navTarget.z - this.position.z;
        const dist = Math.sqrt(tx * tx + tz * tz);
        const stopDist = this.followTarget ? 2.5 : 0.6;
        if (dist > stopDist) {
          dx = (tx / dist) * speed;
          dz = (tz / dist) * speed;
          dy = Math.abs(ty) > 0.2 ? Math.sign(ty) * 0.1 : 0;
          this.yaw = (Math.atan2(-tx, tz) * 180) / Math.PI;
        } else if (!this.followTarget) {
          this.navTarget = null;
          this.emit('navigationCompleted', { position: roundPos(this.position) });
        }
      } else if (this.activeMovements.size > 0) {
        if (this.activeMovements.has('forward')) {
          dx -= Math.sin(yawRad) * speed;
          dz += Math.cos(yawRad) * speed;
        }
        if (this.activeMovements.has('back')) {
          dx += Math.sin(yawRad) * speed;
          dz -= Math.cos(yawRad) * speed;
        }
        if (this.activeMovements.has('left')) {
          dx -= Math.cos(yawRad) * speed;
          dz -= Math.sin(yawRad) * speed;
        }
        if (this.activeMovements.has('right')) {
          dx += Math.cos(yawRad) * speed;
          dz += Math.sin(yawRad) * speed;
        }
        if (this.activeMovements.has('jump')) {
          dy += 0.42;
          this.activeMovements.delete('jump');
        }
      } else {
        return;
      }

      this.position.x += dx;
      this.position.y += dy;
      this.position.z += dz;
      this.tick += 1n;

      try {
        this.client.queue('move_player', this.buildMovePlayerPacket({ onGround: dy <= 0 }));
        this.emitRadarTick();
      } catch {
        // ignore if socket closed mid-tick
      }
    }, 100);
    this.moveTimer.unref?.();
  }

  emitRadarTick(force = false) {
    if (this.state !== 'online') return;
    const now = Date.now();
    if (!force && now - this.lastRadarEmitAt < 100) return;
    this.lastRadarEmitAt = now;
    this.emit('worldTick');
  }

  async startViewer() {
    this.assertCapability('viewer3d');
  }

  stopViewer() {
    return this.getViewerStatus();
  }

  getViewerStatus() {
    return {
      supported: false,
      running: false,
      port: null,
      note: '3D block screen is Java Edition only. Use the real-time 2D Radar for Bedrock bots.',
    };
  }

  getTextSchemaFlags() {
    const version = this.negotiatedVersion || this.config.version;
    if (!version || version === 'auto') {
      return { hasCategory: false, hasCategoryFields: false, hasFilteredFlag: false };
    }
    try {
      const md = require('minecraft-data')(`bedrock_${version}`);
      const fields = md?.protocol?.types?.packet_text?.[1] || [];
      const hasCategory = fields.some((f) => f.name === 'category');
      const hasCategoryFields = fields.some(
        (f) => Array.isArray(f.type) && f.type[0] === 'switch' && f.type[1]?.compareTo === 'category'
      );
      const hasFilteredFlag = fields.some((f) => f.name === 'has_filtered_message');
      return { hasCategory, hasCategoryFields, hasFilteredFlag };
    } catch {
      return { hasCategory: false, hasCategoryFields: false, hasFilteredFlag: false };
    }
  }

  buildMovePlayerPacket({ onGround = true } = {}) {
    return {
      runtime_id: Number(this.runtimeEntityId ?? 0),
      position: {
        x: Number(this.position?.x) || 0,
        y: Number(this.position?.y) || 0,
        z: Number(this.position?.z) || 0,
      },
      pitch: Number(this.pitch) || 0,
      yaw: Number(this.yaw) || 0,
      head_yaw: Number(this.yaw) || 0,
      mode: 'normal',
      on_ground: Boolean(onGround),
      ridden_runtime_id: 0,
      tick: BigInt(this.tick),
    };
  }

  buildTextPacket(message) {
    const flags = this.getTextSchemaFlags();
    const base = {
      type: 'chat',
      needs_translation: false,
      source_name: this.config.username,
      message: String(message),
      xuid: '',
      platform_chat_id: '',
    };
    if (flags.hasCategory) {
      base.category = 'authored';
      if (flags.hasCategoryFields) {
        base.chat = 'chat';
        base.whisper = 'whisper';
        base.announcement = 'announcement';
      }
    }
    if (flags.hasFilteredFlag) {
      base.has_filtered_message = false;
    } else {
      base.filtered_message = '';
    }
    return base;
  }

  stopTimers() {
    if (this.moveTimer) {
      clearInterval(this.moveTimer);
      this.moveTimer = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  cleanupClient() {
    this.stopTimers();
    if (this.client) {
      try {
        this.client.disconnect('Shutdown');
      } catch {
        // ignore
      }
      this.client = null;
    }
  }

  async disconnect(reason = 'Stopped by user') {
    this.manualDisconnect = true;
    this.state = 'disconnecting';
    this.emit('stateChange', { state: this.state });
    this.stopTimers();
    if (this.client) {
      try {
        this.client.disconnect(reason);
      } catch {
        // ignore
      }
      this.client = null;
    }
    this.activeMovements.clear();
    this.navTarget = null;
    this.followTarget = null;
    this.state = 'offline';
    this.connectedAt = null;
    this.emit('stateChange', { state: this.state });
  }

  ensureOnline() {
    if (!this.client || this.state !== 'online') {
      throw new Error(`Bedrock bot "${this.config.username}" is not online`);
    }
  }

  async sendChat(message) {
    this.ensureOnline();
    this.client.queue('text', this.buildTextPacket(message));
    return { sent: true, message: String(message) };
  }

  setMovement(action, active = true) {
    this.ensureOnline();
    if (active) this.activeMovements.add(action);
    else this.activeMovements.delete(action);
    return { action, active: Boolean(active), mode: 'move_player_packet' };
  }

  stopMovement() {
    this.ensureOnline();
    this.activeMovements.clear();
    this.navTarget = null;
    this.followTarget = null;
    return { stopped: true };
  }

  async lookAt(yaw, pitch) {
    this.ensureOnline();
    this.yaw = Number(yaw) || 0;
    this.pitch = Number(pitch) || 0;
    if (this.position && this.runtimeEntityId !== null) {
      this.tick += 1n;
      this.client.queue('move_player', this.buildMovePlayerPacket({ onGround: true }));
    }
    return { yaw: this.yaw, pitch: this.pitch };
  }

  async goto(x, y, z) {
    this.ensureOnline();
    const tx = Number(x);
    const ty = Number(y);
    const tz = Number(z);
    if (![tx, ty, tz].every(Number.isFinite)) {
      throw new Error('Invalid navigation coordinates');
    }
    this.followTarget = null;
    this.navTarget = { x: tx, y: ty, z: tz };
    return { started: true, mode: 'direct_coordinate_steering', target: this.navTarget };
  }

  async followPlayer(username, distance = 3) {
    this.ensureOnline();
    const found = [...this.entities.values()].find((e) => e.name === username);
    if (!found) {
      throw new Error(`Bedrock entity for player "${username}" is not currently tracked nearby`);
    }
    this.followTarget = username;
    return { following: username, distance, mode: 'basic_packet_steering' };
  }

  stopFollowing() {
    this.ensureOnline();
    this.followTarget = null;
    this.navTarget = null;
    return { following: null };
  }

  getInventory() {
    return {
      supported: true,
      readOnly: true,
      note: 'Bedrock inventory is best-effort read-only packet tracking (inventory_content).',
      items: this.inventoryItems,
      totalSlots: 36,
      usedSlots: this.inventoryItems.length,
    };
  }

  getPlayers() {
    return [...this.players.values()].map((p) => ({
      username: p.username,
      ping: null,
      position: p.position ? roundPos(p.position) : null,
      distance: p.position && this.position ? Number(distance3D(this.position, p.position).toFixed(1)) : null,
    }));
  }

  getHealth() {
    return { health: this.health, food: this.food, saturation: null };
  }

  getWorldState() {
    const entities = [...this.entities.values()]
      .map((e) => ({
        ...e,
        position: e.position ? roundPos(e.position) : null,
        distance: e.position && this.position ? Number(distance3D(this.position, e.position).toFixed(1)) : null,
      }))
      .sort((a, b) => (a.distance ?? 999) - (b.distance ?? 999))
      .slice(0, 25);

    return {
      supported: true,
      partial: true,
      note: 'Bedrock world awareness tracks position, dimension, players, and entities. Block lookup and biome info are unsupported.',
      version: this.negotiatedVersion,
      position: roundPos(this.position),
      yaw: Number(this.yaw.toFixed(3)),
      pitch: Number(this.pitch.toFixed(3)),
      dimension: this.dimension,
      biome: null,
      timeOfDay: null,
      isRaining: null,
      blockBelow: null,
      players: this.getPlayers(),
      entities,
      navigation: {
        active: Boolean(this.navTarget || this.followTarget),
        mode: this.followTarget ? 'follow' : this.navTarget ? 'direct_goto' : 'idle',
        target: this.followTarget || this.navTarget,
      },
    };
  }
}

module.exports = { BedrockEngine };
