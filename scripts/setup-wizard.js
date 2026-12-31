'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline');

const ROOT = path.resolve(__dirname, '..');
const ENV_PATH = path.join(ROOT, '.env');

function checkEnvironment() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  console.log(`Node.js version: ${process.version}`);
  if (major < 22 || (major === 22 && minor < 5)) {
    console.warn('WARNING: Node.js >= 22.5.0 is required for built-in node:sqlite.');
  } else {
    console.log('✓ node:sqlite available');
  }

  for (const dir of ['data', 'logs', 'backups', 'plugins']) {
    fs.mkdirSync(path.join(ROOT, dir), { recursive: true });
    console.log(`✓ Directory ready: ./${dir}`);
  }

  try {
    require('mineflayer');
    console.log('✓ Java engine (mineflayer) OK');
  } catch (err) {
    console.warn(`✗ Java engine issue: ${err.message}`);
  }

  try {
    const { loadBedrockProtocol } = require('../src/engines/bedrock/loadProtocol');
    loadBedrockProtocol();
    console.log('✓ Bedrock engine (bedrock-protocol) OK');
  } catch (err) {
    console.warn(`✗ Bedrock engine issue: ${err.message}`);
  }
}

function ask(rl, question, fallback = '') {
  return new Promise((resolve) => {
    const suffix = fallback ? ` [${fallback}]` : '';
    rl.question(`${question}${suffix}: `, (ans) => resolve(ans.trim() || fallback));
  });
}

async function main() {
  console.log('\n=== Ultimate Minecraft Bot Platform — Setup Wizard ===\n');
  checkEnvironment();

  if (process.argv.includes('--check-only')) {
    return;
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const host = await ask(rl, 'Bind host (keep 127.0.0.1 for local security)', '127.0.0.1');
    const port = await ask(rl, 'Dashboard port', '3000');
    const enableAuth = (await ask(rl, 'Enable dashboard login authentication? (true/false)', 'false')).toLowerCase() === 'true';
    let adminUsername = 'admin';
    let adminPassword = '';
    if (enableAuth) {
      adminUsername = await ask(rl, 'Admin username', 'admin');
      adminPassword = await ask(rl, 'Admin password (min 8 chars)', '');
      if (adminPassword.length < 8) {
        console.warn('Password too short; please edit ADMIN_PASSWORD in .env before starting.');
      }
    }
    const maxBots = await ask(rl, 'Maximum total bots', '10');
    const sessionSecret = crypto.randomBytes(32).toString('hex');

    const content = [
      `HOST=${host}`,
      `PORT=${port}`,
      `NODE_ENV=production`,
      `DASHBOARD_AUTH_ENABLED=${enableAuth}`,
      `ADMIN_USERNAME=${adminUsername}`,
      `ADMIN_PASSWORD=${adminPassword}`,
      `SESSION_SECRET=${sessionSecret}`,
      `MAX_TOTAL_BOTS=${maxBots}`,
      `DB_PATH=./data/platform.sqlite`,
      `BACKUP_DIR=./backups`,
      `LOG_DIR=./logs`,
      `LOG_LEVEL=info`,
      '',
    ].join('\n');

    fs.writeFileSync(ENV_PATH, content, { mode: 0o600 });
    console.log(`\n✓ Wrote ${ENV_PATH}`);
    console.log('Run `npm start` to launch the platform.\n');
  } finally {
    rl.close();
  }
}

main().catch((err) => {
  console.error('Setup failed:', err);
  process.exit(1);
});
