'use strict';

const { createId, nowIso } = require('../utils/helpers');
const { ValidationError, ForbiddenError } = require('../utils/errors');

class CommandService {
  constructor({ db, botManager, navigationService, logger }) {
    this.db = db;
    this.botManager = botManager;
    this.navigationService = navigationService;
    this.logger = logger;
    this.customCommands = new Map();
  }

  registerCommand(name, { description, usage, permission = 'user', handler }) {
    this.customCommands.set(name.toLowerCase(), { description, usage, permission, handler });
  }

  getHelp() {
    const builtins = [
      { command: '/bot help', description: 'Show available commands' },
      { command: '/bot list', description: 'List all configured bots' },
      { command: '/bot create <edition> <username> <host> [port] [version]', description: 'Create a new Java or Bedrock bot' },
      { command: '/bot start <botId|username>', description: 'Start a bot connection' },
      { command: '/bot stop <botId|username>', description: 'Stop a bot connection' },
      { command: '/bot restart <botId|username>', description: 'Restart a bot' },
      { command: '/bot status [botId|username]', description: 'Show bot status summary' },
      { command: '/bot follow <botId|username> <player> [distance]', description: 'Follow a player' },
      { command: '/bot unfollow <botId|username>', description: 'Stop following' },
      { command: '/bot goto <botId|username> <x> <y> <z>', description: 'Navigate to coordinates' },
      { command: '/bot home <botId|username>', description: 'Return to configured home' },
      { command: '/bot chat <botId|username> <message>', description: 'Send a chat message' },
      { command: '/bot inventory <botId|username>', description: 'Inspect bot inventory' },
      { command: '/bot pause <botId|username>', description: 'Pause automation' },
      { command: '/bot resume <botId|username>', description: 'Resume automation' },
    ];
    for (const [name, def] of this.customCommands.entries()) {
      builtins.push({ command: def.usage || `/bot ${name}`, description: def.description || 'Plugin command' });
    }
    return builtins;
  }

  resolveBot(identifier) {
    if (!identifier) throw new ValidationError('Bot ID or username is required');
    if (this.botManager.bots.has(identifier)) return this.botManager.bots.get(identifier);
    const byName = [...this.botManager.bots.values()].find(
      (b) => b.username.toLowerCase() === String(identifier).toLowerCase()
    );
    if (!byName) throw new ValidationError(`Bot "${identifier}" not found`);
    return byName;
  }

  recordHistory(command, actor, status, output) {
    try {
      this.db.run(
        'INSERT INTO command_history (id, command, actor, status, output, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        [createId('cmd'), command, actor, status, typeof output === 'string' ? output : JSON.stringify(output), nowIso()]
      );
    } catch {
      // non-fatal
    }
  }

  getHistory(limit = 50) {
    return this.db.all(
      'SELECT id, command, actor, status, output, created_at AS createdAt FROM command_history ORDER BY created_at DESC LIMIT ?',
      [Math.min(200, Number(limit) || 50)]
    );
  }

  async execute(rawCommand, user = { username: 'dashboard', role: 'admin' }) {
    const trimmed = String(rawCommand || '').trim();
    const parts = trimmed.split(/\s+/);
    if (parts[0] !== '/bot') {
      throw new ValidationError('Commands must start with /bot (try /bot help)');
    }
    const sub = (parts[1] || 'help').toLowerCase();
    const args = parts.slice(2);

    try {
      let result;
      if (this.customCommands.has(sub)) {
        const def = this.customCommands.get(sub);
        if (def.permission === 'admin' && user.role !== 'admin' && user.role !== 'api') {
          throw new ForbiddenError(`Admin permission required for /bot ${sub}`);
        }
        result = await def.handler({ args, user, botManager: this.botManager });
      } else {
        switch (sub) {
          case 'help':
            result = this.getHelp();
            break;
          case 'list':
            result = this.botManager.listBots().map((b) => ({
              id: b.id,
              username: b.username,
              edition: b.edition,
              state: b.state,
              server: `${b.host}:${b.port}`,
            }));
            break;
          case 'create': {
            const [edition, username, host, port, version] = args;
            if (!edition || !username || !host) {
              throw new ValidationError('Usage: /bot create <java|bedrock> <username> <host> [port] [version]');
            }
            if (!['java', 'bedrock'].includes(edition)) {
              throw new ValidationError('Edition must be "java" or "bedrock"');
            }
            result = this.botManager.createBot({
              edition,
              username,
              host,
              port: port ? Number(port) : edition === 'bedrock' ? 19132 : 25565,
              version: version || 'auto',
            });
            break;
          }
          case 'start':
            result = await this.botManager.startBot(this.resolveBot(args[0]).id);
            break;
          case 'stop':
            result = await this.botManager.stopBot(this.resolveBot(args[0]).id);
            break;
          case 'restart':
            result = await this.botManager.restartBot(this.resolveBot(args[0]).id);
            break;
          case 'status':
            result = args[0] ? this.resolveBot(args[0]).getSummary() : this.botManager.listBots();
            break;
          case 'follow':
            result = await this.navigationService.execute(this.resolveBot(args[0]).id, {
              action: 'follow',
              target: args[1],
              distance: args[2] ? Number(args[2]) : 3,
            });
            break;
          case 'unfollow':
            result = await this.navigationService.execute(this.resolveBot(args[0]).id, { action: 'unfollow' });
            break;
          case 'goto':
            result = await this.navigationService.execute(this.resolveBot(args[0]).id, {
              action: 'goto',
              x: Number(args[1]),
              y: Number(args[2]),
              z: Number(args[3]),
            });
            break;
          case 'home':
            result = await this.navigationService.execute(this.resolveBot(args[0]).id, { action: 'home' });
            break;
          case 'chat': {
            const bot = this.resolveBot(args[0]);
            const message = args.slice(1).join(' ');
            result = await bot.sendChat(message);
            break;
          }
          case 'inventory':
            result = this.resolveBot(args[0]).engine.getInventory();
            break;
          case 'pause': {
            const bot = this.resolveBot(args[0]);
            bot.pauseAutomation();
            result = { id: bot.id, automationPaused: true };
            break;
          }
          case 'resume': {
            const bot = this.resolveBot(args[0]);
            bot.resumeAutomation();
            result = { id: bot.id, automationPaused: false };
            break;
          }
          default:
            throw new ValidationError(`Unknown subcommand "${sub}". Try /bot help`);
        }
      }

      this.recordHistory(trimmed, user.username || 'dashboard', 'ok', result);
      return { ok: true, command: trimmed, result };
    } catch (err) {
      this.recordHistory(trimmed, user.username || 'dashboard', 'error', err.message);
      throw err;
    }
  }
}

module.exports = { CommandService };
