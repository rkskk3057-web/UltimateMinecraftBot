'use strict';

module.exports = {
  init(ctx) {
    ctx.registerCommand('greet', {
      description: 'Send a configured greeting message from a bot (via welcome-banner plugin)',
      usage: '/bot greet <botId|username> [target]',
      permission: 'user',
      async handler({ args, botManager }) {
        const idOrName = args[0];
        const target = args[1] || 'everyone';
        const bot =
          botManager.bots.get(idOrName) ||
          [...botManager.bots.values()].find((b) => b.username.toLowerCase() === String(idOrName || '').toLowerCase());
        if (!bot) throw new Error(`Bot "${idOrName}" not found`);
        const template = ctx.config.greetingTemplate || 'Hello {target}!';
        const msg = template.replace('{target}', target);
        return bot.sendChat(msg);
      },
    });

    ctx.registerWidget({
      id: 'welcome-banner-status',
      title: 'Welcome Banner Plugin',
      description: 'Provides /bot greet command for cooperative servers.',
    });

    ctx.logger.info('Welcome Banner plugin initialized');
  },

  shutdown() {
    // cleanup hooks if needed
  },
};
