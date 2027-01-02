'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const mc = require('minecraft-protocol');
const { createLogger } = require('../src/utils/logger');
const { JavaEngine, configureSafeMovements } = require('../src/engines/java/JavaEngine');
const { getJavaEngineInfo } = require('../src/engines/java/info');
const { BedrockEngine } = require('../src/engines/bedrock/BedrockEngine');
const { getBedrockEngineInfo } = require('../src/engines/bedrock/info');

function getFreeTcpPort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const port = s.address().port;
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

test('Bedrock engine loads bedrock-protocol and reports honest capability gaps', () => {
  const info = getBedrockEngineInfo();
  assert.equal(info.available, true, `bedrock-protocol should load cleanly: ${info.loadError}`);
  assert.equal(info.capabilities.chat, true);
  assert.equal(info.capabilities.movement, true);
  assert.equal(info.capabilities.pathfinding, false);
  assert.equal(info.capabilities.crafting, false);
  assert.equal(info.capabilities.farming, false);
  assert.equal(info.capabilities.fishing, false);
  assert.equal(info.capabilities.biome, false);

  const engine = new BedrockEngine(
    { id: 'bed_1', username: 'BedTester', host: '127.0.0.1', port: 19132, version: 'auto', authMode: 'offline' },
    createLogger({ silent: true })
  );
  assert.throws(() => engine.assertCapability('pathfinding'), /not supported by the bedrock engine/);
  assert.throws(() => engine.assertCapability('crafting'), /not supported by the bedrock engine/);
  assert.equal(engine.getInventory().readOnly, true);
  assert.equal(engine.getWorldState().partial, true);
});

test('Java engine metadata lists tested versions and server software support', () => {
  const info = getJavaEngineInfo();
  assert.equal(info.edition, 'java');
  assert.equal(info.capabilities.pathfinding, true);
  assert.equal(info.capabilities.crafting, true);
  assert.ok(info.softwareSupport.some((s) => s.name === 'Paper'));
  assert.ok(info.softwareSupport.some((s) => s.name === 'Fabric'));
});

test('Java pathfinding favors safe routes and avoids destructive movement', () => {
  const movements = {
    blocksToAvoid: new Set(),
    entitiesToAvoid: new Set(),
    scafoldingBlocks: [1],
  };
  const registry = {
    blocksByName: {
      magma_block: { id: 12 },
      cactus: { id: 13 },
    },
    entitiesByName: {
      creeper: { id: 50 },
      zombie: { id: 51 },
      chicken: { id: 52 },
    },
  };

  configureSafeMovements(movements, registry, null);

  assert.equal(movements.canDig, false);
  assert.equal(movements.allow1by1towers, false);
  assert.equal(movements.maxDropDown, 3);
  assert.equal(movements.infiniteLiquidDropdownDistance, false);
  assert.equal(movements.liquidCost, 4);
  assert.deepEqual(movements.scafoldingBlocks, []);
  assert.deepEqual([...movements.blocksToAvoid], [12, 13]);
  assert.deepEqual([...movements.entitiesToAvoid], ['creeper', 'zombie']);
});

test('Java pathfinding only digs, scaffolds, and increases drop height when explicitly configured', () => {
  const movements = {
    blocksToAvoid: new Set(),
    entitiesToAvoid: new Set(),
    scafoldingBlocks: [1, 2],
  };
  configureSafeMovements(movements, { blocksByName: {}, entitiesByName: {} }, {
    allowDig: true,
    allowScaffolding: true,
    avoidHostileMobs: false,
    maxDropDown: 4,
  });

  assert.equal(movements.canDig, true);
  assert.equal(movements.allow1by1towers, true);
  assert.equal(movements.maxDropDown, 4);
  assert.deepEqual(movements.scafoldingBlocks, [1, 2]);
  assert.equal(movements.entitiesToAvoid.size, 0);
});

test('JavaEngine connects to a real local minecraft-protocol test server, chats, and disconnects cleanly', async () => {
  const port = await getFreeTcpPort();
  const version = '1.20.4';
  const mcData = require('minecraft-data')(version);
  const server = mc.createServer({
    'online-mode': false,
    host: '127.0.0.1',
    port,
    version,
    motd: 'UMB Test Server',
    maxPlayers: 10,
  });

  await new Promise((resolve) => server.once('listening', resolve));

  let receivedChat = null;
  server.on('playerJoin', (client) => {
    const loginPacket = mcData.loginPacket;
    client.write('login', {
      ...loginPacket,
      entityId: client.id,
      maxPlayers: 10,
      viewDistance: 4,
      simulationDistance: 4,
      isFlat: true,
      enforcesSecureChat: false,
    });
    client.write('position', {
      x: 0,
      y: 64,
      z: 0,
      yaw: 0,
      pitch: 0,
      flags: 0x00,
      teleportId: 1,
    });
    client.write('update_health', { health: 20, food: 20, foodSaturation: 5 });

    client.on('chat', (pkt) => {
      receivedChat = pkt.message;
    });
    client.on('chat_message', (pkt) => {
      receivedChat = pkt.message;
    });
  });

  const engine = new JavaEngine(
    { id: 'java_test', username: 'TestBot', host: '127.0.0.1', port, version, authMode: 'offline' },
    createLogger({ silent: true })
  );

  try {
    await engine.connect();
    assert.equal(engine.state, 'online');
    const health = engine.getHealth();
    assert.equal(health.health, 20);
    assert.equal(health.food, 20);

    const world = engine.getWorldState();
    assert.equal(world.supported, true);
    assert.equal(world.position.y, 64);

    engine.bot.emit('path_update', {
      status: 'success',
      path: [{ x: 0, y: 64, z: 0 }, { x: 2, y: 64, z: 2 }],
      cost: 4.5,
      time: 12.3,
      visitedNodes: 8,
      generatedNodes: 12,
    });
    const pathfinding = engine.getWorldState().pathfinding;
    assert.equal(pathfinding.status, 'success');
    assert.equal(pathfinding.pathLength, 2);
    assert.deepEqual(pathfinding.path[1], { x: 2, y: 64, z: 2 });

    await engine.sendChat('Hello from UMB test!');
    await new Promise((r) => setTimeout(r, 250));
    assert.equal(receivedChat, 'Hello from UMB test!');

    engine.setMovement('forward', true);
    engine.stopMovement();

    const viewer = await engine.startViewer({ firstPerson: true, viewDistance: 2 });
    assert.equal(viewer.supported, true);
    assert.equal(viewer.running, true);
    assert.ok(viewer.port > 0);
    const vRes = await fetch(`http://127.0.0.1:${viewer.port}/`);
    assert.equal(vRes.status, 200);
    engine.stopViewer();
    assert.equal(engine.getViewerStatus().running, false);

    await engine.disconnect('Test complete');
    assert.equal(engine.state, 'offline');
  } finally {
    await engine.disconnect('Cleanup');
    server.close();
  }
});

test('BedrockEngine connects to a real local bedrock-protocol RakNet UDP server, chats, moves, and disconnects cleanly', async () => {
  const { loadBedrockProtocol } = require('../src/engines/bedrock/loadProtocol');
  const bp = loadBedrockProtocol();
  const version = '1.21.130';
  const port = 29140 + Math.floor(Math.random() * 500);
  const server = bp.createServer({ host: '127.0.0.1', port, version, offline: true });

  let receivedChat = null;
  let receivedMove = null;
  server.on('connect', (client) => {
    client.on('join', () => {
      client.write('play_status', { status: 'login_success' });
      client.write('play_status', { status: 'player_spawn' });
    });
    client.on('text', (pkt) => {
      receivedChat = pkt.message;
    });
    client.on('move_player', (pkt) => {
      receivedMove = pkt;
    });
  });

  await new Promise((r) => setTimeout(r, 400));

  const engine = new BedrockEngine(
    { id: 'bed_live_test', username: 'BedTestBot', host: '127.0.0.1', port, version, authMode: 'offline' },
    createLogger({ silent: true })
  );

  let radarTicks = 0;
  engine.on('worldTick', () => { radarTicks += 1; });

  try {
    await engine.connect();
    assert.equal(engine.state, 'online');
    assert.equal(engine.getViewerStatus().supported, false);
    await assert.rejects(() => engine.startViewer(), /not supported by the bedrock engine/);

    engine.position = { x: 2, y: 64, z: -3 };
    engine.runtimeEntityId = 1;

    await engine.sendChat('Hello from Bedrock test!');
    await engine.lookAt(90, 5);
    await engine.goto(6, 64, -3);
    await new Promise((r) => setTimeout(r, 450));

    assert.equal(receivedChat, 'Hello from Bedrock test!');
    assert.ok(receivedMove && receivedMove.position, 'Server should receive move_player packets');
    assert.ok(radarTicks >= 1, 'BedrockEngine should emit worldTick for zero-delay 2D radar');

    engine.stopMovement();
    await engine.disconnect('Test complete');
    assert.equal(engine.state, 'offline');
  } finally {
    await engine.disconnect('Cleanup');
    server.close();
  }
});
