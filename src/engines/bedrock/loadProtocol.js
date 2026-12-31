'use strict';

const fs = require('node:fs');
const path = require('node:path');

let cachedModule = null;

/**
 * Loads bedrock-protocol cleanly and checks Linux 6+ prebuild symlink compatibility
 * for raknet-native (Node-API prebuild ships under linux-5-x64).
 */
function ensureLinuxPrebuildCompat() {
  if (process.platform !== 'linux' || process.arch !== 'x64') return;
  try {
    const raknetDir = path.dirname(require.resolve('raknet-native/package.json'));
    const prebuildsDir = path.join(raknetDir, 'prebuilds');
    const linux5 = path.join(prebuildsDir, 'linux-5-x64');
    const major = process.release ? require('node:os').release().split('.')[0] : null;
    if (major && Number(major) >= 6 && fs.existsSync(linux5)) {
      const target = path.join(prebuildsDir, `linux-${major}-x64`);
      if (!fs.existsSync(target)) {
        fs.symlinkSync('linux-5-x64', target);
      }
    }
  } catch {
    // non-fatal; bedrock-protocol import will report exact error if unavailable
  }
}

function loadBedrockProtocol() {
  if (cachedModule) return cachedModule;
  ensureLinuxPrebuildCompat();
  cachedModule = require('bedrock-protocol');
  return cachedModule;
}

module.exports = { loadBedrockProtocol, ensureLinuxPrebuildCompat };
