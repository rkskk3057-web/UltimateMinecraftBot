'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPlatform } = require('../src/app');

async function reqJson(baseUrl, route, opts = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json();
  return { status: res.status, data };
}

test('Full REST API lifecycle, dashboard HTML serving, backups, and auth enforcement', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'umb-api-'));
  const platform = await createPlatform({
    dbPath: path.join(tmpDir, 'api.sqlite'),
    backupDir: path.join(tmpDir, 'backups'),
    logDir: null,
    silentLogs: true,
    disableBackgroundTimers: true,
    port: 0,
  });

  try {
    const addr = await platform.start(0);
    const base = `http://127.0.0.1:${addr.port}`;

    // Dashboard HTML served cleanly
    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.ok(html.includes('Ultimate Minecraft Bot Platform'));
    assert.ok(html.includes('/manifest.webmanifest'));
    assert.ok(html.includes('serverHealthStatus'));

    const manifestRes = await fetch(`${base}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
    const manifest = await manifestRes.json();
    assert.equal(manifest.display, 'standalone');
    assert.equal(manifest.start_url, '/');
    const serviceWorkerRes = await fetch(`${base}/service-worker.js`);
    assert.equal(serviceWorkerRes.status, 200);

    // Health & docs
    const health = await reqJson(base, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.status, 'ok');
    const aiProvider = await reqJson(base, '/api/ai/provider');
    assert.equal(aiProvider.status, 200);
    assert.equal(aiProvider.data.available, false);
    const unavailableAdvice = await reqJson(base, '/api/ai/advice', {
      method: 'POST',
      body: { question: 'How do I stay safe at night?' },
    });
    assert.equal(unavailableAdvice.status, 503);
    const docs = await reqJson(base, '/api/docs');
    assert.ok(docs.data.endpoints.length >= 20);

    // Engines compatibility
    const engines = await reqJson(base, '/api/engines');
    assert.equal(engines.status, 200);
    assert.equal(engines.data.bedrock.available, true);
    assert.ok(engines.data.matrix.length >= 10);

    // Servers CRUD
    const srv = await reqJson(base, '/api/servers', {
      method: 'POST',
      body: { name: 'Paper Box', edition: 'java', host: '127.0.0.1', port: 25565, version: '1.21.4', software: 'paper' },
    });
    assert.equal(srv.status, 201);

    // Bots CRUD + validation error
    const badBot = await reqJson(base, '/api/bots', {
      method: 'POST',
      body: { username: 'bad name!', edition: 'java', host: '127.0.0.1' },
    });
    assert.equal(badBot.status, 400);

    const bot = await reqJson(base, '/api/bots', {
      method: 'POST',
      body: { username: 'ApiBot01', edition: 'java', serverId: srv.data.id, home: { x: 10, y: 64, z: -5 } },
    });
    assert.equal(bot.status, 201);

    const detail = await reqJson(base, `/api/bots/${bot.data.id}`);
    assert.equal(detail.status, 200);
    assert.equal(detail.data.username, 'ApiBot01');

    const pathSettings = await reqJson(base, `/api/bots/${bot.data.id}`, {
      method: 'PATCH',
      body: { settings: { pathfinding: { allowDig: true, maxDropDown: 4 } } },
    });
    assert.equal(pathSettings.status, 200);
    const updatedPathSettings = await reqJson(base, `/api/bots/${bot.data.id}`, {
      method: 'PATCH',
      body: { settings: { pathfinding: { avoidHostileMobs: false } } },
    });
    assert.equal(updatedPathSettings.status, 200);
    const world = await reqJson(base, `/api/bots/${bot.data.id}/world`);
    assert.equal(world.data.pathfinding.settings.allowDig, true);
    assert.equal(world.data.pathfinding.settings.maxDropDown, 4);
    assert.equal(world.data.pathfinding.settings.avoidHostileMobs, false);

    // Groups
    const grp = await reqJson(base, '/api/groups', {
      method: 'POST',
      body: { name: 'Builders', botIds: [bot.data.id] },
    });
    assert.equal(grp.status, 201);
    assert.equal(grp.data.botIds.length, 1);

    // Profiles
    const profs = await reqJson(base, '/api/profiles');
    assert.equal(profs.data.length, 15);
    const dup = await reqJson(base, `/api/profiles/${profs.data[0].id}/duplicate`, {
      method: 'POST',
      body: { name: 'My Custom AFK' },
    });
    assert.equal(dup.status, 201);
    assert.equal((await reqJson(base, `/api/profiles/${dup.data.id}`, { method: 'DELETE' })).status, 200);

    // Tasks queue lifecycle
    const task = await reqJson(base, '/api/tasks', {
      method: 'POST',
      body: { botId: bot.data.id, type: 'wait', label: 'Wait 1s', priority: 7 },
    });
    assert.equal(task.status, 201);
    const paused = await reqJson(base, `/api/tasks/${task.data.id}/pause`, { method: 'POST' });
    assert.equal(paused.data.status, 'paused');
    const resumed = await reqJson(base, `/api/tasks/${task.data.id}/resume`, { method: 'POST' });
    assert.equal(resumed.data.status, 'queued');
    const cancelled = await reqJson(base, `/api/tasks/${task.data.id}/cancel`, { method: 'POST' });
    assert.equal(cancelled.data.status, 'cancelled');

    // Scripts validate & run
    const valBad = await reqJson(base, '/api/scripts/validate', { method: 'POST', body: { code: 'require("fs")' } });
    assert.equal(valBad.data.valid, false);
    const scr = await reqJson(base, '/api/scripts', {
      method: 'POST',
      body: { name: 'Echo', code: 'return bot.getStatus().username;', triggerEvent: 'manual' },
    });
    assert.equal(scr.status, 201);
    const run = await reqJson(base, `/api/scripts/${scr.data.id}/run`, { method: 'POST', body: { botId: bot.data.id } });
    assert.equal(run.data.status, 'completed');
    assert.equal(run.data.output.result, 'ApiBot01');

    // Backup & export
    const bk = await reqJson(base, '/api/database/backups', { method: 'POST', body: { label: 'api' } });
    assert.equal(bk.status, 201);
    const exp = await reqJson(base, '/api/database/export');
    assert.equal(exp.data.bots.length, 1);

    // 404 JSON on unknown API path
    const missing = await reqJson(base, '/api/does-not-exist');
    assert.equal(missing.status, 404);
    assert.equal(missing.data.error, 'NOT_FOUND');

    // Command console
    const cmd = await reqJson(base, '/api/commands', { method: 'POST', body: { command: '/bot status ApiBot01' } });
    assert.equal(cmd.data.result.username, 'ApiBot01');
  } finally {
    await platform.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('REST API enforces login & API key auth when DASHBOARD_AUTH_ENABLED=true', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'umb-auth-'));
  const platform = await createPlatform({
    dbPath: path.join(tmpDir, 'auth.sqlite'),
    backupDir: path.join(tmpDir, 'backups'),
    logDir: null,
    silentLogs: true,
    disableBackgroundTimers: true,
    authEnabled: true,
    adminUsername: 'admin',
    adminPassword: 'TestPassword99!',
    port: 0,
  });

  try {
    const addr = await platform.start(0);
    const base = `http://127.0.0.1:${addr.port}`;

    // Unauthenticated request rejected
    const unauth = await reqJson(base, '/api/bots');
    assert.equal(unauth.status, 401);

    // Login succeeds
    const login = await reqJson(base, '/api/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'TestPassword99!' },
    });
    assert.equal(login.status, 200);
    const token = login.data.token;

    // Authorized call works
    const authed = await reqJson(base, '/api/bots', { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(authed.status, 200);

    // Create API key and verify X-API-Key access
    const keyRes = await reqJson(base, '/api/api-keys', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: { name: 'test-client' },
    });
    assert.equal(keyRes.status, 201);
    const viaKey = await reqJson(base, '/api/overview', { headers: { 'X-API-Key': keyRes.data.key } });
    assert.equal(viaKey.status, 200);
  } finally {
    await platform.shutdown();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
