'use strict';

const minecraftData = require('minecraft-data');

const BEDROCK_CAPABILITIES = {
  chat: true,
  movement: true,
  navigation: true, // basic straight-line move_player steering (no block grid)
  pathfinding: false,
  follow: true, // basic coordinate follow via move_player
  players: true,
  entities: true,
  worldAwareness: true, // position, dimension, players, entities only
  blockLookup: false,
  biome: false,
  dimension: true,
  inventory: true, // read-only best-effort packet tracking
  itemCollect: false,
  crafting: false,
  chest: false,
  furnace: false,
  farming: false,
  fishing: false,
  autoEat: false,
  durability: false,
  viewer3d: false,
  authModes: ['offline', 'microsoft'],
};

function getBedrockEngineInfo() {
  let available = false;
  let loadError = null;
  try {
    const { loadBedrockProtocol } = require('./loadProtocol');
    loadBedrockProtocol();
    available = true;
  } catch (err) {
    loadError = err.message;
  }

  const recentVersions = (minecraftData.versions?.bedrock || [])
    .filter((v) => /^\d+\.\d+(\.\d+)?$/.test(v.minecraftVersion))
    .slice(0, 25)
    .map((v) => v.minecraftVersion);

  return {
    edition: 'bedrock',
    library: 'bedrock-protocol',
    available,
    loadError,
    defaultPort: 19132,
    recentVersions,
    capabilities: BEDROCK_CAPABILITIES,
    supportedFeatures: [
      'Bedrock RakNet UDP server connections & auto version detection',
      'Authorized offline-mode or official Microsoft authentication',
      'Player list & join/leave tracking',
      'Entity spawn, movement & despawn tracking',
      'Chat send and receive (text packets)',
      'Basic movement & coordinate steering (move_player packets)',
      'Dimension tracking & best-effort read-only inventory packet tracking',
      'Connection health, latency ping & controlled reconnection',
    ],
    unsupportedFeatures: [
      'Full A* block-grid pathfinding & obstacle avoidance (requires full chunk/collision engine)',
      'Block lookup & biome queries',
      'Automated crafting, furnace smelting, chest sorting, farming, and fishing',
      'Automated eating & tool durability automation',
    ],
    limitations: [
      'Never fakes Java Mineflayer feature parity — unsupported actions return explicit UNSUPPORTED_CAPABILITY errors.',
      'Android Termux and platforms without raknet-native prebuilds may require compiling or using jsp-raknet backend.',
    ],
  };
}

module.exports = { BEDROCK_CAPABILITIES, getBedrockEngineInfo };
