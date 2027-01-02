'use strict';

const minecraftData = require('minecraft-data');

const JAVA_CAPABILITIES = {
  chat: true,
  movement: true,
  navigation: true,
  pathfinding: true,
  follow: true,
  players: true,
  entities: true,
  worldAwareness: true,
  blockLookup: true,
  biome: true,
  dimension: true,
  inventory: true,
  itemCollect: true,
  crafting: true,
  chest: true,
  furnace: true,
  farming: true,
  fishing: true,
  autoEat: true,
  durability: true,
  viewer3d: true,
  authModes: ['offline', 'microsoft'],
};

const COMPATIBLE_SOFTWARE = [
  { name: 'Vanilla', status: 'supported', notes: 'Full protocol support across tested Mineflayer versions.' },
  { name: 'Paper', status: 'supported', notes: 'Recommended server software for authorized Java test servers.' },
  { name: 'Purpur', status: 'supported', notes: 'Paper fork; compatible with standard Java protocol.' },
  { name: 'Spigot', status: 'supported', notes: 'Standard Java protocol compatibility.' },
  { name: 'Bukkit / CraftBukkit', status: 'supported', notes: 'Compatible with matching protocol versions.' },
  { name: 'Fabric', status: 'supported', notes: 'Compatible with vanilla protocol mods; custom packets require plugins.' },
  { name: 'Forge / NeoForge', status: 'limited', notes: 'Works only when server permits vanilla-protocol clients without mandatory modded handshakes.' },
];

function getJavaEngineInfo() {
  let testedVersions = [];
  try {
    const mf = require('mineflayer');
    testedVersions = Array.isArray(mf.testedVersions) ? [...mf.testedVersions] : [];
  } catch {
    testedVersions = [];
  }

  const allVersions = (minecraftData.versions?.pc || [])
    .filter((v) => /^\d+\.\d+(\.\d+)?$/.test(v.minecraftVersion))
    .slice(0, 30)
    .map((v) => v.minecraftVersion);

  return {
    edition: 'java',
    library: 'mineflayer',
    pathfinder: 'mineflayer-pathfinder',
    defaultPort: 25565,
    testedVersions,
    recentVersions: allVersions,
    softwareSupport: COMPATIBLE_SOFTWARE,
    capabilities: JAVA_CAPABILITIES,
    limitations: [
      'Offline-mode connections must only be used on servers explicitly permitting offline mode.',
      'Heavily modded Forge/NeoForge servers requiring custom handshake mods are not supported out of the box.',
      'Newest Minecraft releases may take time for Mineflayer / minecraft-data protocol updates.',
    ],
  };
}

module.exports = { JAVA_CAPABILITIES, COMPATIBLE_SOFTWARE, getJavaEngineInfo };
