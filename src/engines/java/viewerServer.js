'use strict';

const http = require('node:http');
const { EventEmitter } = require('node:events');
const express = require('express');
const { Server: SocketIOServer } = require('socket.io');
const { WorldView } = require('prismarine-viewer/viewer/lib/worldView');
const { setupRoutes } = require('prismarine-viewer/lib/common');

/**
 * Pure-JS Mineflayer 3D viewer server using prismarine-viewer's WorldView
 * and browser WebGL static bundle, avoiding the unused server-side `canvas` import.
 */
function startMineflayerViewer(bot, { viewDistance = 4, firstPerson = true, port = 0, host = '127.0.0.1' } = {}) {
  const app = express();
  const server = http.createServer(app);
  const io = new SocketIOServer(server);

  setupRoutes(app, '');

  const sockets = [];
  const primitives = {};

  bot.viewer = new EventEmitter();

  bot.viewer.erase = (id) => {
    delete primitives[id];
    for (const s of sockets) s.emit('primitive', { id });
  };

  bot.viewer.drawBoxGrid = (id, start, end, color = 'aqua') => {
    primitives[id] = { type: 'boxgrid', id, start, end, color };
    for (const s of sockets) s.emit('primitive', primitives[id]);
  };

  bot.viewer.drawLine = (id, points, color = 0xff0000) => {
    primitives[id] = { type: 'line', id, points, color };
    for (const s of sockets) s.emit('primitive', primitives[id]);
  };

  bot.viewer.drawPoints = (id, points, color = 0xff0000, size = 5) => {
    primitives[id] = { type: 'points', id, points, color, size };
    for (const s of sockets) s.emit('primitive', primitives[id]);
  };

  io.on('connection', (socket) => {
    socket.emit('version', bot.version);
    sockets.push(socket);

    const worldView = new WorldView(bot.world, viewDistance, bot.entity.position, socket);
    worldView.init(bot.entity.position);

    worldView.on('blockClicked', (block, face, button) => {
      bot.viewer.emit('blockClicked', block, face, button);
    });

    for (const id of Object.keys(primitives)) {
      socket.emit('primitive', primitives[id]);
    }

    function botPosition() {
      const packet = { pos: bot.entity.position, yaw: bot.entity.yaw, addMesh: true };
      if (firstPerson) packet.pitch = bot.entity.pitch;
      socket.emit('position', packet);
      worldView.updatePosition(bot.entity.position);
    }

    bot.on('move', botPosition);
    worldView.listenToBot(bot);

    socket.on('disconnect', () => {
      bot.removeListener('move', botPosition);
      worldView.removeListenersFromBot(bot);
      const idx = sockets.indexOf(socket);
      if (idx >= 0) sockets.splice(idx, 1);
    });
  });

  bot.viewer.close = () => {
    for (const s of [...sockets]) {
      try { s.disconnect(true); } catch { /* ignore */ }
    }
    try { io.close(); } catch { /* ignore */ }
    try { server.close(); } catch { /* ignore */ }
  };

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.off('error', reject);
      const addr = server.address();
      resolve({ port: addr.port });
    });
  });
}

module.exports = { startMineflayerViewer };
