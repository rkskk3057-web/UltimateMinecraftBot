'use strict';

class NavigationService {
  constructor({ botManager, logger }) {
    this.botManager = botManager;
    this.logger = logger;
  }

  async execute(botId, cmd) {
    const bot = this.botManager.getBotInstance(botId);
    const action = cmd.action;

    switch (action) {
      case 'forward':
      case 'back':
      case 'left':
      case 'right':
      case 'jump':
      case 'sprint':
      case 'sneak': {
        const active = cmd.active !== undefined ? Boolean(cmd.active) : true;
        const res = bot.engine.setMovement(action, active);
        if (active && cmd.durationMs && action !== 'jump') {
          const ms = Math.min(30000, Math.max(50, Number(cmd.durationMs)));
          setTimeout(() => {
            try {
              if (bot.engine.state === 'online') bot.engine.setMovement(action, false);
            } catch {
              // ignore
            }
          }, ms).unref?.();
        }
        bot.currentActivity = active ? `moving:${action}` : 'idle';
        bot.recordActivity(`Movement ${action}=${active}`);
        return res;
      }

      case 'stop': {
        const res = bot.engine.stopMovement();
        bot.currentActivity = 'idle';
        bot.recordActivity('Stopped movement');
        return res;
      }

      case 'look': {
        const res = await bot.engine.lookAt(cmd.yaw ?? 0, cmd.pitch ?? 0);
        bot.recordActivity(`Looked to yaw=${res.yaw}, pitch=${res.pitch}`);
        return res;
      }

      case 'follow': {
        if (!cmd.target) throw new Error('Target player username is required');
        const res = await bot.engine.followPlayer(cmd.target, cmd.distance ?? 3);
        bot.currentActivity = `following:${cmd.target}`;
        bot.recordActivity(`Following ${cmd.target}`);
        return res;
      }

      case 'unfollow': {
        const res = bot.engine.stopFollowing();
        bot.currentActivity = 'idle';
        bot.recordActivity('Stopped following');
        return res;
      }

      case 'goto': {
        if (cmd.x === undefined || cmd.y === undefined || cmd.z === undefined) {
          throw new Error('Coordinates x, y, and z are required for goto');
        }
        const res = await bot.engine.goto(cmd.x, cmd.y, cmd.z);
        bot.currentActivity = `goto:${cmd.x},${cmd.y},${cmd.z}`;
        bot.recordActivity(`Navigating to (${cmd.x}, ${cmd.y}, ${cmd.z})`);
        return res;
      }

      case 'home': {
        if (!bot.home) {
          throw new Error(`No home coordinates configured for bot "${bot.username}"`);
        }
        const res = await bot.engine.goto(bot.home.x, bot.home.y, bot.home.z);
        bot.currentActivity = `goto:home`;
        bot.recordActivity(`Returning home (${bot.home.x}, ${bot.home.y}, ${bot.home.z})`);
        return res;
      }

      default:
        throw new Error(`Unsupported movement action: ${action}`);
    }
  }

  async executeGroup(groupId, cmd) {
    return this.botManager.runGroupAction(groupId, (bot) => this.execute(bot.id, cmd));
  }
}

module.exports = { NavigationService };
