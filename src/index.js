'use strict';

const { createPlatform } = require('./app');

async function main() {
  const platform = await createPlatform();
  await platform.start();

  let shuttingDown = false;
  const handleShutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    platform.logger.info(`Received ${signal}, shutting down gracefully...`, { category: 'server' });
    try {
      await platform.shutdown();
      process.exit(0);
    } catch (err) {
      console.error('Shutdown error:', err);
      process.exit(1);
    }
  };

  process.on('SIGINT', () => handleShutdown('SIGINT'));
  process.on('SIGTERM', () => handleShutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    platform.logger.error(`Unhandled rejection: ${reason?.message || reason}`, { category: 'process' });
  });
}

main().catch((err) => {
  console.error('Failed to start Ultimate Minecraft Bot Platform:', err);
  process.exit(1);
});
