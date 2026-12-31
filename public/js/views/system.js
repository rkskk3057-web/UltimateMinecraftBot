'use strict';

window.UMB.views = window.UMB.views || {};

UMB.drawSparkline = (canvas, points, color, maxVal) => {
  if (!canvas || !canvas.getContext) return;
  const ctx = canvas.getContext('2d');
  const w = (canvas.width = canvas.clientWidth * (window.devicePixelRatio || 1));
  const h = (canvas.height = canvas.clientHeight * (window.devicePixelRatio || 1));
  ctx.clearRect(0, 0, w, h);
  if (!points.length) return;
  const max = maxVal || Math.max(10, ...points) * 1.15;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2 * (window.devicePixelRatio || 1);
  ctx.beginPath();
  points.forEach((v, i) => {
    const x = points.length === 1 ? w / 2 : (i / (points.length - 1)) * w;
    const y = h - (Math.max(0, v) / max) * (h - 14) - 7;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
};

UMB.views.plugins = async (el) => {
  const plugins = await UMB.api('/plugins');
  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h3 class="card-title">Installed Plugins (${plugins.length})</h3><span class="muted">Drop folders into <code>./plugins/</code> with a valid <code>plugin.json</code></span></div>
      <div class="grid grid-2">
        ${plugins.map((p) => `
          <div class="card" style="background:var(--bg)">
            <div class="card-head">
              <div><strong>${UMB.esc(p.name)}</strong> <span class="muted mono">v${UMB.esc(p.version)}</span></div>
              ${p.error ? UMB.badge('error') : UMB.badge(p.enabled ? 'enabled' : 'disabled', p.enabled ? 'ok' : 'offline')}
            </div>
            <p class="muted" style="font-size:12.5px;margin:0 0 8px">${UMB.esc(p.description)}</p>
            ${p.error ? `<div class="notice notice-warn" style="margin-bottom:8px">${UMB.esc(p.error)}</div>` : ''}
            <div class="toolbar">
              <button class="btn btn-sm ${p.enabled ? 'btn-danger' : 'btn-primary'}" data-ptog="${p.id}" data-en="${p.enabled}">${p.enabled ? 'Disable' : 'Enable'}</button>
              <button class="btn btn-sm" data-pcfg="${p.id}">Configure</button>
            </div>
          </div>`).join('') || '<div class="empty">No plugins found.</div>'}
      </div>
    </div>
  `;
  el.querySelectorAll('[data-ptog]').forEach((b) => b.onclick = async () => {
    try { await UMB.api(`/plugins/${b.dataset.ptog}/toggle`, { method: 'POST', body: { enabled: b.dataset.en !== 'true' } }); UMB.refresh(); }
    catch (e) { UMB.toast(e.message, 'error'); }
  });
  el.querySelectorAll('[data-pcfg]').forEach((b) => b.onclick = () => {
    const p = plugins.find((x) => x.id === b.dataset.pcfg);
    UMB.modal.open(`Configure ${p.name}`, `
      <form id="pcForm" class="form-grid">
        <div class="field field-full"><label>Plugin Config JSON</label><textarea class="textarea" name="config" style="min-height:160px">${UMB.esc(JSON.stringify(p.config, null, 2))}</textarea></div>
        <div class="field field-full toolbar" style="justify-content:flex-end"><button class="btn btn-primary" type="submit">Save Config</button></div>
      </form>`, (body) => {
      body.querySelector('#pcForm').onsubmit = async (e) => {
        e.preventDefault();
        try {
          await UMB.api(`/plugins/${p.id}/config`, { method: 'PATCH', body: { config: JSON.parse(new FormData(e.target).get('config')) } });
          UMB.modal.close(); UMB.toast('Config saved'); UMB.refresh();
        } catch (err) { UMB.toast(err.message, 'error'); }
      };
    });
  });
};

UMB.views.scripts = async (el) => {
  const [scripts, runs, bots] = await Promise.all([UMB.api('/scripts'), UMB.api('/scripts/runs?limit=15'), UMB.api('/bots')]);
  el.innerHTML = `
    <div class="notice">Scripts execute in a restricted <code>node:vm</code> sandbox with a 2s timeout and allowlisted <code>bot</code> API (no <code>require</code>, <code>process</code>, <code>fs</code>, or network access).</div>
    <div class="grid grid-2">
      <div class="card">
        <div class="card-head"><h3 class="card-title">Scripts &amp; Templates</h3><button class="btn btn-primary btn-sm" id="newScrBtn">+ New Script</button></div>
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Trigger</th><th>Status</th><th>Actions</th></tr></thead><tbody>
          ${scripts.map((s) => `
            <tr>
              <td><strong>${UMB.esc(s.name)}</strong> ${s.isTemplate ? UMB.badge('template', 'bedrock') : ''}</td>
              <td class="mono">${UMB.esc(s.triggerEvent)}</td>
              <td>${UMB.badge(s.paused ? 'paused' : s.enabled ? 'enabled' : 'manual', s.enabled && !s.paused ? 'ok' : 'offline')}</td>
              <td>
                <button class="btn btn-sm btn-primary" data-srun="${s.id}">Run</button>
                <button class="btn btn-sm" data-sedit="${s.id}">Edit</button>
                ${s.isTemplate ? '' : `<button class="btn btn-sm btn-danger" data-sdel="${s.id}">✕</button>`}
              </td>
            </tr>`).join('')}
        </tbody></table></div>
      </div>
      <div class="card">
        <div class="card-head"><h3 class="card-title">Execution History</h3></div>
        <div class="log-box" style="max-height:280px">
          ${runs.length ? runs.map((r) => `<div class="log-line"><span class="log-time">${UMB.fmtTime(r.createdAt)}</span>${UMB.badge(r.status)}<span>${UMB.esc(r.errorMessage || (r.output?.logs || []).join(' | ') || 'OK')} <span class="muted">(${r.durationMs}ms)</span></span></div>`).join('') : '<div class="empty">No script runs yet.</div>'}
        </div>
      </div>
    </div>
  `;

  const openEditor = (script) => {
    UMB.modal.open(script ? `Edit: ${script.name}` : 'New Workflow Script', `
      <form id="scrForm" class="form-grid">
        <div class="field"><label>Name</label><input class="input" name="name" required value="${UMB.esc(script?.name || '')}" /></div>
        <div class="field"><label>Trigger Event</label><select class="select" name="triggerEvent">
          ${['manual', 'playerJoined', 'playerLeft', 'chat', 'spawn', 'botDied', 'healthChanged', 'navigationCompleted'].map((ev) => `<option value="${ev}" ${script?.triggerEvent === ev ? 'selected' : ''}>${ev}</option>`).join('')}
        </select></div>
        <div class="field field-full"><label>Code (async body with bot, event, vars, log, delay)</label><textarea class="textarea" name="code" style="min-height:200px">${UMB.esc(script?.code || "const s = bot.getStatus();\nlog('Running on ' + s.username);\nreturn s;")}</textarea></div>
        <div class="field"><label>Variables JSON</label><input class="input mono" name="variables" value="${UMB.esc(JSON.stringify(script?.variables || {}))}" /></div>
        <div class="field" style="display:flex;gap:14px;align-items:flex-end">
          <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="enabled" ${script?.enabled ? 'checked' : ''} /> Enabled</label>
          <label style="display:flex;gap:6px;align-items:center"><input type="checkbox" name="paused" ${script?.paused ? 'checked' : ''} /> Paused</label>
        </div>
        <div class="field field-full toolbar" style="justify-content:flex-end">
          <button type="button" class="btn btn-sm" id="valScrBtn">Validate</button>
          <button class="btn btn-primary btn-sm" type="submit">Save Script</button>
        </div>
      </form>`, (body) => {
      body.querySelector('#valScrBtn').onclick = async () => {
        const res = await UMB.api('/scripts/validate', { method: 'POST', body: { code: body.querySelector('[name="code"]').value } });
        UMB.toast(res.valid ? 'Script syntax & safety check passed!' : res.errors.join('; '), res.valid ? 'info' : 'error');
      };
      body.querySelector('#scrForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        const payload = {
          name: f.get('name'),
          triggerEvent: f.get('triggerEvent'),
          code: f.get('code'),
          variables: JSON.parse(f.get('variables') || '{}'),
          enabled: f.get('enabled') === 'on',
          paused: f.get('paused') === 'on',
        };
        try {
          if (script && !script.isTemplate) await UMB.api(`/scripts/${script.id}`, { method: 'PATCH', body: payload });
          else await UMB.api('/scripts', { method: 'POST', body: payload });
          UMB.modal.close(); UMB.toast('Script saved'); UMB.refresh();
        } catch (err) { UMB.toast(err.message, 'error'); }
      };
    });
  };
  el.querySelector('#newScrBtn').onclick = () => openEditor(null);
  el.querySelectorAll('[data-sedit]').forEach((b) => b.onclick = () => openEditor(scripts.find((s) => s.id === b.dataset.sedit)));
  el.querySelectorAll('[data-sdel]').forEach((b) => b.onclick = async () => { await UMB.api(`/scripts/${b.dataset.sdel}`, { method: 'DELETE' }); UMB.refresh(); });
  el.querySelectorAll('[data-srun]').forEach((b) => b.onclick = async () => {
    try {
      const botId = bots[0]?.id || null;
      const r = await UMB.api(`/scripts/${b.dataset.srun}/run`, { method: 'POST', body: { botId } });
      UMB.toast(`Run ${r.status} (${r.durationMs}ms)`, r.status === 'failed' ? 'error' : 'info');
      UMB.refresh();
    } catch (e) { UMB.toast(e.message, 'error'); }
  });
};

UMB.views.logs = async (el) => {
  const { live, errors } = await UMB.api('/logs?limit=150');
  el.innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <div class="card-head"><h3 class="card-title">Live Activity Logs (${live.length})</h3><button class="btn btn-sm" id="logsRefresh">Refresh</button></div>
      <div class="log-box" id="liveLogBox">
        ${live.map((l) => `<div class="log-line"><span class="log-time">${UMB.fmtTime(l.timestamp)}</span><span class="badge badge-${l.level === 'error' ? 'error' : l.level === 'warn' ? 'warn' : 'offline'}">${l.category}</span><span class="log-${l.level}">${UMB.esc(l.message)}</span></div>`).join('') || '<div class="empty">No logs recorded yet.</div>'}
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h3 class="card-title">Persisted Error History (${errors.length})</h3></div>
      <div class="table-wrap"><table><thead><tr><th>Time</th><th>Source</th><th>Bot</th><th>Message</th></tr></thead><tbody>
        ${errors.map((e) => `<tr><td class="mono">${UMB.fmtTime(e.createdAt)}</td><td>${UMB.esc(e.source)}</td><td class="mono">${UMB.esc(e.botId || 'system')}</td><td class="log-error">${UMB.esc(e.message)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">No errors recorded.</td></tr>'}
      </tbody></table></div>
    </div>
  `;
  el.querySelector('#logsRefresh').onclick = () => UMB.views.logs(el);
};

UMB.views.performance = async (el) => {
  const { diagnostics, history } = await UMB.api('/monitoring?limit=60');
  el.innerHTML = `
    <div class="grid grid-4" style="margin-bottom:14px">
      <div class="stat-card"><div class="stat-label">CPU</div><div class="stat-value">${diagnostics.metrics.cpuPercent}%</div><div class="stat-sub">${diagnostics.cpus} cores</div></div>
      <div class="stat-card"><div class="stat-label">System RAM</div><div class="stat-value">${diagnostics.metrics.ramPercent}%</div><div class="stat-sub">${diagnostics.memory.systemTotalMb} MB total</div></div>
      <div class="stat-card"><div class="stat-label">Process RSS</div><div class="stat-value">${diagnostics.memory.processRssMb} MB</div><div class="stat-sub">Heap: ${diagnostics.memory.heapUsedMb} MB</div></div>
      <div class="stat-card"><div class="stat-label">Uptime</div><div class="stat-value">${diagnostics.uptimeSec}s</div><div class="stat-sub">Node ${UMB.esc(diagnostics.nodeVersion)}</div></div>
    </div>
    <div class="grid grid-2">
      <div class="card"><div class="card-head"><h3 class="card-title">CPU History (%)</h3></div><canvas class="chart-canvas" id="cpuChart"></canvas></div>
      <div class="card"><div class="card-head"><h3 class="card-title">Process RSS History (MB)</h3></div><canvas class="chart-canvas" id="ramChart"></canvas></div>
    </div>
  `;
  UMB.drawSparkline(el.querySelector('#cpuChart'), history.map((h) => h.cpuPercent), '#22c55e', 100);
  UMB.drawSparkline(el.querySelector('#ramChart'), history.map((h) => h.processRssMb), '#38bdf8');
};

UMB.views.database = async (el) => {
  const { health, backups } = await UMB.api('/database/backups');
  el.innerHTML = `
    <div class="grid grid-stats" style="margin-bottom:14px">
      <div class="stat-card"><div class="stat-label">DB Health</div><div class="stat-value" style="color:${health.healthy ? 'var(--green-bright)' : 'var(--danger)'}">${health.healthy ? 'Healthy' : 'Error'}</div></div>
      <div class="stat-card"><div class="stat-label">Tables</div><div class="stat-value">${health.tables ?? 0}</div></div>
      <div class="stat-card"><div class="stat-label">Size</div><div class="stat-value">${UMB.fmtBytes(health.sizeBytes)}</div></div>
      <div class="stat-card"><div class="stat-label">Backups</div><div class="stat-value">${backups.length}</div></div>
    </div>
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">Backups &amp; Export</h3>
        <div class="toolbar">
          <button class="btn btn-primary btn-sm" id="bkCreateBtn">Create Backup Now</button>
          <a class="btn btn-sm" href="/api/database/export" download="umb-export.json">Export JSON</a>
        </div>
      </div>
      <div class="table-wrap"><table><thead><tr><th>Backup File</th><th>Size</th><th>Created</th><th>Action</th></tr></thead><tbody>
        ${backups.map((b) => `<tr><td class="mono">${UMB.esc(b.fileName)}</td><td>${UMB.fmtBytes(b.sizeBytes)}</td><td>${new Date(b.createdAt).toLocaleString()}</td><td><button class="btn btn-sm btn-danger" data-restore="${UMB.esc(b.fileName)}">Restore</button></td></tr>`).join('') || '<tr><td colspan="4" class="empty">No backups yet.</td></tr>'}
      </tbody></table></div>
    </div>
  `;
  el.querySelector('#bkCreateBtn').onclick = async () => {
    try { await UMB.api('/database/backups', { method: 'POST', body: { label: 'manual' } }); UMB.toast('Backup created'); UMB.refresh(); }
    catch (e) { UMB.toast(e.message, 'error'); }
  };
  el.querySelectorAll('[data-restore]').forEach((b) => b.onclick = async () => {
    if (!confirm(`Restore database from ${b.dataset.restore}? A pre-restore snapshot will be created automatically.`)) return;
    try { await UMB.api('/database/restore', { method: 'POST', body: { fileName: b.dataset.restore } }); UMB.toast('Database restored'); UMB.refresh(); }
    catch (e) { UMB.toast(e.message, 'error'); }
  });
};

UMB.views.api = async (el) => {
  const [keys, docs] = await Promise.all([UMB.api('/api-keys'), UMB.api('/docs')]);
  el.innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <div class="card-head"><h3 class="card-title">API Keys (SHA-256 Hashed)</h3><button class="btn btn-primary btn-sm" id="newKeyBtn">+ Generate Key</button></div>
      <div class="table-wrap"><table><thead><tr><th>Name</th><th>Prefix</th><th>Last Used</th><th>Status</th><th>Action</th></tr></thead><tbody>
        ${keys.map((k) => `<tr><td><strong>${UMB.esc(k.name)}</strong></td><td class="mono">${UMB.esc(k.prefix)}…</td><td class="muted">${k.lastUsedAt ? new Date(k.lastUsedAt).toLocaleString() : 'Never'}</td><td>${UMB.badge(k.enabled ? 'active' : 'disabled', k.enabled ? 'ok' : 'offline')}</td><td><button class="btn btn-sm btn-danger" data-kdel="${k.id}">Revoke</button></td></tr>`).join('') || '<tr><td colspan="5" class="empty">No API keys created.</td></tr>'}
      </tbody></table></div>
    </div>
    <div class="card">
      <div class="card-head"><h3 class="card-title">REST API Endpoints</h3><span class="muted">${UMB.esc(docs.authentication)}</span></div>
      <div class="table-wrap"><table><thead><tr><th>Method</th><th>Endpoint</th><th>Description</th></tr></thead><tbody>
        ${docs.endpoints.map((ep) => `<tr><td class="mono">${UMB.badge(ep.method, 'bedrock')}</td><td class="mono">${UMB.esc(ep.path)}</td><td class="muted">${UMB.esc(ep.desc)}</td></tr>`).join('')}
      </tbody></table></div>
    </div>
  `;
  el.querySelector('#newKeyBtn').onclick = async () => {
    const name = prompt('API key label (e.g. local-cli):');
    if (!name) return;
    try {
      const k = await UMB.api('/api-keys', { method: 'POST', body: { name } });
      UMB.modal.open('Copy Your New API Key', `<div class="notice">This key is shown <strong>only once</strong>. It is stored hashed with SHA-256.</div><pre class="log-box mono" style="user-select:all">${UMB.esc(k.key)}</pre>`);
      UMB.refresh();
    } catch (e) { UMB.toast(e.message, 'error'); }
  };
  el.querySelectorAll('[data-kdel]').forEach((b) => b.onclick = async () => {
    await UMB.api(`/api-keys/${b.dataset.kdel}`, { method: 'DELETE' }); UMB.refresh();
  });
};

UMB.views.settings = async (el) => {
  const s = await UMB.api('/settings');
  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h3 class="card-title">Platform Limits &amp; Security Settings</h3></div>
      <div class="notice">Listening on <code>${UMB.esc(s.host)}:${s.port}</code> · Dashboard auth: <strong>${s.authEnabled ? 'ENABLED' : 'Localhost-only (no login)'}</strong> (configure in <code>.env</code>).</div>
      <form id="setForm" class="form-grid">
        <div class="field"><label>Max Total Bots</label><input class="input" name="maxTotalBots" type="number" value="${s.limits.maxTotalBots}" /></div>
        <div class="field"><label>Max Java Bots</label><input class="input" name="maxJavaBots" type="number" value="${s.limits.maxJavaBots}" /></div>
        <div class="field"><label>Max Bedrock Bots</label><input class="input" name="maxBedrockBots" type="number" value="${s.limits.maxBedrockBots}" /></div>
        <div class="field"><label>Max Concurrent Connects</label><input class="input" name="maxConcurrentConnects" type="number" value="${s.limits.maxConcurrentConnects}" /></div>
        <div class="field"><label>Max Reconnect Attempts</label><input class="input" name="maxReconnectAttempts" type="number" value="${s.limits.maxReconnectAttempts}" /></div>
        <div class="field"><label>Chat Min Interval (ms)</label><input class="input" name="chatMinIntervalMs" type="number" value="${s.limits.chatMinIntervalMs}" /></div>
        <div class="field field-full toolbar" style="justify-content:flex-end"><button class="btn btn-primary" type="submit">Save Limits</button></div>
      </form>
    </div>
  `;
  el.querySelector('#setForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const limits = {};
    for (const [k, v] of f.entries()) limits[k] = Number(v);
    try { await UMB.api('/settings', { method: 'PATCH', body: { limits } }); UMB.toast('Settings saved'); }
    catch (err) { UMB.toast(err.message, 'error'); }
  };
};
