'use strict';

const net = require('node:net');
const mineflayer = require('mineflayer');
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');
const { Vec3 } = require('vec3');
const { BaseEngine } = require('../BaseEngine');
const { JAVA_CAPABILITIES } = require('./info');
const { distance3D, roundPos } = require('../../utils/helpers');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

const CONTROL_MAP = {
  forward: 'forward',
  back: 'back',
  left: 'left',
  right: 'right',
  jump: 'jump',
  sprint: 'sprint',
  sneak: 'sneak',
};

const HAZARD_BLOCKS = ['magma_block', 'cactus', 'sweet_berry_bush', 'powder_snow', 'campfire', 'soul_campfire'];
const HOSTILE_ENTITIES = [
  'blaze', 'cave_spider', 'creeper', 'drowned', 'elder_guardian', 'endermite', 'evoker', 'ghast',
  'guardian', 'hoglin', 'husk', 'magma_cube', 'phantom', 'piglin_brute', 'pillager', 'ravager',
  'shulker', 'silverfish', 'skeleton', 'slime', 'spider', 'stray', 'vex', 'vindicator', 'witch',
  'wither_skeleton', 'warden', 'zoglin', 'zombie',
];

function normalizePathfindingSettings(settings = {}) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) settings = {};
  const dropDown = Number(settings.maxDropDown);
  return {
    allowDig: settings.allowDig === true,
    allowScaffolding: settings.allowScaffolding === true,
    avoidHostileMobs: settings.avoidHostileMobs !== false,
    maxDropDown: Number.isInteger(dropDown) ? Math.min(4, Math.max(1, dropDown)) : 3,
  };
}

function configureSafeMovements(movements, registry, rawSettings = {}) {
  const settings = normalizePathfindingSettings(rawSettings);
  movements.canDig = settings.allowDig;
  movements.allow1by1towers = settings.allowScaffolding;
  movements.allowEntityDetection = true;
  movements.allowParkour = true;
  movements.allowSprinting = true;
  movements.dontCreateFlow = true;
  movements.dontMineUnderFallingBlock = true;
  movements.maxDropDown = settings.maxDropDown;
  movements.infiniteLiquidDropdownDistance = false;
  movements.liquidCost = 4;
  movements.entityCost = 4;
  if (!settings.allowScaffolding) movements.scafoldingBlocks = [];

  for (const name of HAZARD_BLOCKS) {
    const block = registry.blocksByName[name];
    if (block) movements.blocksToAvoid.add(block.id);
  }
  if (settings.avoidHostileMobs) {
    for (const name of HOSTILE_ENTITIES) {
      if (registry.entitiesByName[name]) movements.entitiesToAvoid.add(name);
    }
  }
  return movements;
}

function categorizeItem(name = '') {
  const n = name.toLowerCase();
  if (/bread|apple|beef|pork|chicken|mutton|rabbit|cod|salmon|carrot|potato|beetroot|cookie|cake|pie|stew|soup|berry|melon|kelp/.test(n)) {
    return 'food';
  }
  if (/sword|pickaxe|axe|shovel|hoe|shears|flint_and_steel|fishing_rod|bow|crossbow|trident|shield|helmet|chestplate|leggings|boots/.test(n)) {
    return 'tools';
  }
  if (/ore|ingot|raw_|diamond|emerald|lapis|redstone|coal|gold|iron|copper|netherite|quartz/.test(n)) {
    return 'ores';
  }
  if (/stone|dirt|grass|wood|log|planks|cobble|sand|gravel|glass|brick|concrete|terracotta|wool|obsidian|slab|stairs|deepslate/.test(n)) {
    return 'blocks';
  }
  return 'misc';
}

class JavaEngine extends BaseEngine {
  constructor(botConfig, logger) {
    super('java', botConfig, logger);
    this.bot = null;
    this.mcData = null;
    this.followTarget = null;
    this.manualDisconnect = false;
    this.pingTimer = null;
    this.lastHealth = null;
    this.lastFood = null;
    this.lastInventorySig = '';
    this.navigationStatus = { active: false, mode: 'idle', target: null };
    this.pathfinding = {
      status: 'idle',
      path: [],
      pathLength: 0,
      cost: null,
      timeMs: null,
      visitedNodes: 0,
      generatedNodes: 0,
      settings: normalizePathfindingSettings(botConfig.settings?.pathfinding),
    };
    this.viewer = null;
    this.lastRadarEmitAt = 0;
  }

  getCapabilities() {
    return { ...JAVA_CAPABILITIES };
  }

  async connect() {
    if (this.bot && (this.state === 'online' || this.state === 'connecting')) {
      return this.getDiagnostics();
    }

    this.manualDisconnect = false;
    this.state = 'connecting';
    this.lastError = null;
    this.emit('stateChange', { state: this.state });

    const options = {
      host: this.config.host,
      port: Number(this.config.port) || 25565,
      username: this.config.username,
      auth: this.config.authMode === 'microsoft' ? 'microsoft' : 'offline',
      version: this.config.version && this.config.version !== 'auto' ? this.config.version : false,
      hideErrors: false,
      checkTimeoutInterval: 30000,
    };

    this.logger?.info(`Connecting Java bot "${options.username}" to ${options.host}:${options.port} (version=${options.version || 'auto'}, auth=${options.auth})`, {
      category: 'java-engine',
      botId: this.config.id,
    });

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

      const connectTimeout = setTimeout(() => {
        if (!settled && this.state === 'connecting') {
          const err = new Error(`Connection timed out to ${options.host}:${options.port}`);
          this.lastError = err.message;
          this.state = 'error';
          if (this.listenerCount('error') > 0) this.emit('error', err);
          this.emit('stateChange', { state: this.state, error: err.message });
          this.cleanupBot();
          settleErr(err);
        }
      }, 25000);

      try {
        const bot = mineflayer.createBot(options);
        this.bot = bot;
        bot.loadPlugin(pathfinder);

        bot.once('spawn', () => {
          clearTimeout(connectTimeout);
          try {
            this.mcData = require('minecraft-data')(bot.version);
            const defaultMove = configureSafeMovements(new Movements(bot), bot.registry, this.pathfinding.settings);
            bot.pathfinder.setMovements(defaultMove);
          } catch {
            // pathfinder movements optional if version metadata missing
          }

          this.state = 'online';
          this.connectedAt = new Date().toISOString();
          this.lastHealth = bot.health ?? null;
          this.lastFood = bot.food ?? null;
          this.latencyMs = bot.player?.ping ?? 0;

          this.startPingPolling();
          this.emit('stateChange', { state: this.state });
          this.emit('spawn', {
            position: roundPos(bot.entity?.position),
            version: bot.version,
            dimension: bot.game?.dimension || null,
          });
          settleOk();
        });

        bot.on('chat', (username, message) => {
          this.emit('chat', { username, message, self: username === bot.username });
        });

        bot.on('messagestr', (message) => {
          if (!message || !message.trim()) return;
          this.emit('systemMessage', { message });
        });

        bot.on('playerJoined', (player) => {
          if (player?.username) {
            this.emit('playerJoined', { username: player.username, uuid: player.uuid || null });
          }
        });

        bot.on('playerLeft', (player) => {
          if (player?.username) {
            this.emit('playerLeft', { username: player.username, uuid: player.uuid || null });
          }
        });

        bot.on('health', () => {
          const prevHp = this.lastHealth;
          this.lastHealth = bot.health;
          this.lastFood = bot.food;
          if (prevHp !== bot.health) {
            this.emit('healthChanged', {
              health: bot.health,
              food: bot.food,
              saturation: bot.foodSaturation,
              delta: prevHp !== null ? Number((bot.health - prevHp).toFixed(2)) : 0,
            });
          }
        });

        bot.on('death', () => {
          this.navigationStatus = { active: false, mode: 'idle', target: null };
          this.resetPathfinding();
          this.emit('died', { position: roundPos(bot.entity?.position) });
        });

        bot.on('respawn', () => {
          this.emit('respawn', { position: roundPos(bot.entity?.position) });
        });

        bot.on('entitySpawn', (entity) => {
          if (!entity || entity === bot.entity) return;
          const dist = distance3D(bot.entity?.position, entity.position);
          if (dist <= 24) {
            if (entity.type === 'player') {
              this.emit('nearbyPlayer', {
                username: entity.username || 'player',
                distance: Number(dist.toFixed(1)),
                position: roundPos(entity.position),
              });
            } else {
              this.emit('nearbyEntity', {
                name: entity.name || entity.type || 'entity',
                type: entity.type || 'unknown',
                distance: Number(dist.toFixed(1)),
                position: roundPos(entity.position),
              });
            }
          }
        });

        bot.on('goal_reached', () => {
          this.navigationStatus = { active: false, mode: 'idle', target: null };
          this.resetPathfinding();
          this.emit('navigationCompleted', { position: roundPos(bot.entity?.position) });
        });

        bot.on('path_update', (result) => {
          const path = Array.isArray(result.path) ? result.path : [];
          this.pathfinding = {
            status: result.status || 'unknown',
            path: path
              .filter((point) => point && [point.x, point.y, point.z].every(Number.isFinite))
              .slice(0, 200)
              .map((point) => roundPos(point)),
            pathLength: path.length,
            cost: Number.isFinite(result.cost) ? Number(result.cost.toFixed(2)) : null,
            timeMs: Number.isFinite(result.time) ? Number(result.time.toFixed(1)) : null,
            visitedNodes: Number(result.visitedNodes) || 0,
            generatedNodes: Number(result.generatedNodes) || 0,
          };
        });

        bot.on('path_reset', (reason) => {
          if (reason === 'stuck') {
            this.resetPathfinding('stuck');
            this.emit('navigationFailed', { reason: 'Bot path stuck' });
          }
        });

        bot.on('kicked', (reason) => {
          const text = typeof reason === 'string' ? reason : JSON.stringify(reason);
          this.lastError = `Kicked: ${text}`;
          this.emit('kicked', { reason: text });
        });

        bot.on('error', (err) => {
          clearTimeout(connectTimeout);
          this.lastError = err.message;
          this.emit('error', err);
          if (!settled) {
            this.state = 'error';
            this.emit('stateChange', { state: this.state, error: err.message });
            settleErr(err);
          }
        });

        bot.on('end', (reason) => {
          clearTimeout(connectTimeout);
          this.stopPingPolling();
          this.stopViewer();
          const wasOnline = this.state === 'online';
          this.bot = null;
          this.navigationStatus = { active: false, mode: 'idle', target: null };
          this.resetPathfinding();
          this.state = 'offline';
          this.connectedAt = null;
          this.emit('stateChange', { state: this.state, reason: reason || 'disconnected' });
          this.emit('disconnected', {
            reason: reason || 'disconnected',
            manual: this.manualDisconnect,
            wasOnline,
          });
          if (!settled) settleErr(new Error(reason || 'Connection ended before spawn'));
        });

        const emitRadar = () => this.emitRadarTick();
        bot.on('move', emitRadar);
        bot.on('entityMoved', emitRadar);
        bot.on('entityGone', emitRadar);

        // Emit inventory changes throttled
        bot.on('physicsTick', () => {
          if (!bot.inventory) return;
          const items = bot.inventory.items();
          const sig = items.map((i) => `${i.name}:${i.count}:${i.slot}`).join('|');
          if (sig !== this.lastInventorySig) {
            this.lastInventorySig = sig;
            this.emit('inventoryChanged', { count: items.length, items: this.getInventory().items });
          }
        });
      } catch (err) {
        clearTimeout(connectTimeout);
        this.lastError = err.message;
        this.state = 'error';
        this.emit('stateChange', { state: this.state, error: err.message });
        settleErr(err);
      }
    });
  }

  emitRadarTick(force = false) {
    if (this.state !== 'online') return;
    const now = Date.now();
    if (!force && now - this.lastRadarEmitAt < 100) return;
    this.lastRadarEmitAt = now;
    this.emit('worldTick');
  }

  async startViewer({ firstPerson = true, viewDistance = 4 } = {}) {
    this.ensureOnline();
    if (this.viewer?.running) {
      return this.getViewerStatus();
    }
    const { startMineflayerViewer } = require('./viewerServer');
    const vd = Math.min(8, Math.max(2, Number(viewDistance) || 4));
    const { port } = await startMineflayerViewer(this.bot, {
      port: 0,
      firstPerson: Boolean(firstPerson),
      viewDistance: vd,
    });
    this.viewer = {
      running: true,
      port,
      firstPerson: Boolean(firstPerson),
      viewDistance: vd,
      startedAt: new Date().toISOString(),
    };
    this.logger?.info(`Started 3D viewer for "${this.config.username}" on port ${port}`, {
      category: 'java-engine',
      botId: this.config.id,
    });
    return this.getViewerStatus();
  }

  stopViewer() {
    if (this.bot?.viewer?.close) {
      try {
        this.bot.viewer.close();
      } catch {
        // ignore
      }
    }
    this.viewer = null;
    return this.getViewerStatus();
  }

  getViewerStatus() {
    return {
      supported: true,
      running: Boolean(this.viewer?.running),
      port: this.viewer?.port || null,
      firstPerson: this.viewer?.firstPerson ?? true,
      viewDistance: this.viewer?.viewDistance ?? 4,
      startedAt: this.viewer?.startedAt || null,
    };
  }

  startPingPolling() {
    this.stopPingPolling();
    this.pingTimer = setInterval(() => {
      if (this.bot?.player && typeof this.bot.player.ping === 'number') {
        this.latencyMs = this.bot.player.ping;
      }
    }, 3000);
    this.pingTimer.unref?.();
  }

  stopPingPolling() {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  resetPathfinding(status = 'idle') {
    this.pathfinding = {
      status,
      path: [],
      pathLength: 0,
      cost: null,
      timeMs: null,
      visitedNodes: 0,
      generatedNodes: 0,
      settings: normalizePathfindingSettings(this.config.settings?.pathfinding),
    };
  }

  updatePathfindingSettings(settings = {}) {
    const normalized = normalizePathfindingSettings(settings);
    this.config.settings = { ...(this.config.settings || {}), pathfinding: normalized };
    if (this.bot && this.state === 'online' && this.bot.pathfinder) {
      const movements = configureSafeMovements(new Movements(this.bot), this.bot.registry, normalized);
      this.bot.pathfinder.setMovements(movements);
      this.resetPathfinding('replanning');
    } else {
      this.pathfinding.settings = normalized;
    }
    return normalized;
  }

  cleanupBot() {
    this.stopPingPolling();
    this.stopViewer();
    if (this.bot) {
      try {
        this.bot.quit('Shutdown');
      } catch {
        // ignore
      }
      try {
        this.bot.end();
      } catch {
        // ignore
      }
      this.bot = null;
    }
  }

  async disconnect(reason = 'Stopped by user') {
    this.manualDisconnect = true;
    this.state = 'disconnecting';
    this.emit('stateChange', { state: this.state });
    this.stopPingPolling();
    this.stopViewer();
    if (this.bot) {
      try {
        this.bot.pathfinder?.setGoal(null);
      } catch {
        // ignore
      }
      try {
        this.bot.quit(reason);
      } catch {
        try {
          this.bot.end();
        } catch {
          // ignore
        }
      }
      this.bot = null;
    }
    this.followTarget = null;
    this.navigationStatus = { active: false, mode: 'idle', target: null };
    this.resetPathfinding();
    this.state = 'offline';
    this.connectedAt = null;
    this.emit('stateChange', { state: this.state });
  }

  ensureOnline() {
    if (!this.bot || this.state !== 'online') {
      throw new Error(`Java bot "${this.config.username}" is not online`);
    }
  }

  async sendChat(message) {
    this.ensureOnline();
    this.bot.chat(String(message));
    return { sent: true, message: String(message) };
  }

  setMovement(action, active = true) {
    this.ensureOnline();
    const state = CONTROL_MAP[action];
    if (!state) throw new Error(`Unknown movement action: ${action}`);
    if (action === 'jump' && active) {
      this.bot.setControlState('jump', true);
      setTimeout(() => {
        try {
          this.bot?.setControlState('jump', false);
        } catch {
          // ignore
        }
      }, 350);
    } else {
      this.bot.setControlState(state, Boolean(active));
    }
    return { action, active: Boolean(active) };
  }

  stopMovement() {
    this.ensureOnline();
    for (const ctrl of Object.values(CONTROL_MAP)) {
      this.bot.setControlState(ctrl, false);
    }
    try {
      this.bot.pathfinder?.setGoal(null);
    } catch {
      // ignore
    }
    this.followTarget = null;
    this.navigationStatus = { active: false, mode: 'idle', target: null };
    this.resetPathfinding();
    return { stopped: true };
  }

  async lookAt(yaw, pitch) {
    this.ensureOnline();
    await this.bot.look(Number(yaw) || 0, Number(pitch) || 0, true);
    return { yaw: Number(yaw) || 0, pitch: Number(pitch) || 0 };
  }

  async goto(x, y, z) {
    this.ensureOnline();
    const tx = Number(x);
    const ty = Number(y);
    const tz = Number(z);
    if (![tx, ty, tz].every(Number.isFinite)) {
      throw new Error('Invalid navigation coordinates');
    }
    const goal = new goals.GoalBlock(Math.floor(tx), Math.floor(ty), Math.floor(tz));
    this.navigationStatus = { active: true, mode: 'goto', target: { x: tx, y: ty, z: tz } };
    this.resetPathfinding('searching');
    this.bot.pathfinder.setGoal(goal);
    return { started: true, target: { x: tx, y: ty, z: tz } };
  }

  async followPlayer(username, distance = 3) {
    this.ensureOnline();
    const player = this.bot.players[username];
    if (!player || !player.entity) {
      throw new Error(`Player "${username}" is not visible nearby`);
    }
    const goal = new goals.GoalFollow(player.entity, Number(distance) || 3);
    this.followTarget = username;
    this.navigationStatus = { active: true, mode: 'follow', target: username, distance: Number(distance) || 3 };
    this.resetPathfinding('searching');
    this.bot.pathfinder.setGoal(goal, true);
    return { following: username, distance: Number(distance) || 3 };
  }

  stopFollowing() {
    this.ensureOnline();
    this.bot.pathfinder.setGoal(null);
    this.followTarget = null;
    this.navigationStatus = { active: false, mode: 'idle', target: null };
    this.resetPathfinding();
    return { following: null };
  }

  async eatFood() {
    this.ensureOnline();
    const items = this.bot.inventory.items();
    const food = items.find((i) => categorizeItem(i.name) === 'food');
    if (!food) return { ate: false, reason: 'No food items in inventory' };
    await this.bot.equip(food, 'hand');
    await this.bot.consume();
    return { ate: true, item: food.name };
  }

  async collectNearbyItem(maxDistance = 8) {
    this.ensureOnline();
    const target = Object.values(this.bot.entities || {}).find((e) => {
      if (!e || e.name !== 'item' || !e.position) return false;
      return distance3D(this.bot.entity.position, e.position) <= maxDistance;
    });
    if (!target) return { collected: false, reason: 'No dropped items nearby' };
    await this.goto(target.position.x, target.position.y, target.position.z);
    return { collected: true, navigatingTo: roundPos(target.position) };
  }

  async craftItem(itemName, count = 1) {
    this.ensureOnline();
    if (!this.mcData) throw new Error('minecraft-data not loaded for current version');
    const item = this.mcData.itemsByName[itemName];
    if (!item) throw new Error(`Unknown item: ${itemName}`);
    const table = this.bot.findBlock({
      matching: (b) => b.name === 'crafting_table',
      maxDistance: 5,
    });
    const recipes = this.bot.recipesFor(item.id, null, 1, table);
    if (!recipes || recipes.length === 0) {
      throw new Error(`No available recipe or missing materials for "${itemName}"`);
    }
    await this.bot.craft(recipes[0], Math.max(1, Number(count) || 1), table || undefined);
    return { crafted: true, item: itemName, count: Number(count) || 1 };
  }

  async fishOnce() {
    this.ensureOnline();
    const rod = this.bot.inventory.items().find((i) => i.name === 'fishing_rod');
    if (!rod) throw new Error('No fishing_rod in inventory');
    await this.bot.equip(rod, 'hand');
    await this.bot.fish();
    return { fished: true };
  }

  getInventory() {
    if (!this.bot?.inventory) return { supported: true, items: [], categories: {} };
    const items = this.bot.inventory.items().map((i) => {
      const maxDur = i.maxDurability || null;
      const usedDur = i.durabilityUsed || 0;
      const durabilityPercent = maxDur ? Math.max(0, Math.round(((maxDur - usedDur) / maxDur) * 100)) : null;
      return {
        slot: i.slot,
        name: i.name,
        displayName: i.displayName || i.name,
        count: i.count,
        category: categorizeItem(i.name),
        durabilityPercent,
      };
    });
    const categories = items.reduce((acc, item) => {
      acc[item.category] = (acc[item.category] || 0) + item.count;
      return acc;
    }, {});
    return { supported: true, totalSlots: 36, usedSlots: items.length, items, categories };
  }

  getPlayers() {
    if (!this.bot?.players) return [];
    return Object.values(this.bot.players).map((p) => ({
      username: p.username,
      ping: p.ping ?? null,
      position: p.entity?.position ? roundPos(p.entity.position) : null,
      distance: p.entity?.position && this.bot.entity?.position
        ? Number(distance3D(this.bot.entity.position, p.entity.position).toFixed(1))
        : null,
    }));
  }

  getHealth() {
    if (!this.bot) return { health: null, food: null, saturation: null };
    return {
      health: typeof this.bot.health === 'number' ? Number(this.bot.health.toFixed(1)) : null,
      food: typeof this.bot.food === 'number' ? Number(this.bot.food.toFixed(1)) : null,
      saturation: typeof this.bot.foodSaturation === 'number' ? Number(this.bot.foodSaturation.toFixed(1)) : null,
    };
  }

  getWorldState() {
    if (!this.bot?.entity) {
      return {
        supported: true,
        position: null,
        yaw: null,
        pitch: null,
        dimension: null,
        biome: null,
        timeOfDay: null,
        isRaining: null,
        blockBelow: null,
        players: [],
        entities: [],
        navigation: this.navigationStatus,
        pathfinding: this.pathfinding,
      };
    }

    const pos = this.bot.entity.position;
    let blockBelow = null;
    let biome = null;
    try {
      const below = this.bot.blockAt(new Vec3(Math.floor(pos.x), Math.floor(pos.y) - 1, Math.floor(pos.z)));
      if (below) {
        blockBelow = below.name;
        biome = below.biome?.name || null;
      }
    } catch {
      // ignore if chunk unloaded
    }

    const entities = Object.values(this.bot.entities || {})
      .filter((e) => e && e !== this.bot.entity && e.position)
      .map((e) => ({
        id: e.id,
        name: e.name || e.username || e.type || 'entity',
        type: e.type || 'unknown',
        distance: Number(distance3D(pos, e.position).toFixed(1)),
        position: roundPos(e.position),
      }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, 25);

    return {
      supported: true,
      version: this.bot.version,
      position: roundPos(pos),
      yaw: Number((this.bot.entity.yaw ?? 0).toFixed(3)),
      pitch: Number((this.bot.entity.pitch ?? 0).toFixed(3)),
      dimension: this.bot.game?.dimension || null,
      biome,
      timeOfDay: this.bot.time?.timeOfDay ?? null,
      isRaining: Boolean(this.bot.isRaining),
      blockBelow,
      players: this.getPlayers(),
      entities,
      navigation: this.navigationStatus,
      pathfinding: { ...this.pathfinding, settings: normalizePathfindingSettings(this.config.settings?.pathfinding) },
    };
  }
}

module.exports = { JavaEngine, categorizeItem, configureSafeMovements, normalizePathfindingSettings };
