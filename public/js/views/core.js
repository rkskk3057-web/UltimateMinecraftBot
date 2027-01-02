'use strict';

window.UMB.views = window.UMB.views || {};

UMB.views.overview = async (el) => {
  const data = await UMB.api('/overview');
  const m = data.metrics || {};
  el.innerHTML = `
    <div class="grid grid-stats" style="margin-bottom:14px">
      <div class="stat-card"><div class="stat-label">Total Bots</div><div class="stat-value">${data.bots.total}</div><div class="stat-sub">${data.bots.java} Java · ${data.bots.bedrock} Bedrock</div></div>
      <div class="stat-card"><div class="stat-label">Online / Offline</div><div class="stat-value" style="color:var(--green-bright)">${data.bots.online}</div><div class="stat-sub">${data.bots.offline} offline</div></div>
      <div class="stat-card"><div class="stat-label">Servers</div><div class="stat-value">${data.servers.total}</div><div class="stat-sub">${data.servers.java} Java · ${data.servers.bedrock} Bedrock</div></div>
      <div class="stat-card"><div class="stat-label">Tasks</div><div class="stat-value">${data.tasks.active}</div><div class="stat-sub">${data.tasks.failed} failed · ${data.tasks.completed} done</div></div>
      <div class="stat-card"><div class="stat-label">CPU Usage</div><div class="stat-value">${m.cpuPercent ?? 0}%</div><div class="stat-sub">Live host sample</div></div>
      <div class="stat-card"><div class="stat-label">RAM Usage</div><div class="stat-value">${m.ramPercent ?? 0}%</div><div class="stat-sub">${m.ramUsedMb ?? 0} / ${m.ramTotalMb ?? 0} MB</div></div>
      <div class="stat-card"><div class="stat-label">Avg Latency</div><div class="stat-value">${m.avgLatencyMs !== null && m.avgLatencyMs !== undefined ? m.avgLatencyMs + ' ms' : '—'}</div><div class="stat-sub">${data.plugins} plugin(s) active</div></div>
    </div>

    <div class="grid grid-2">
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">Quick Actions</h3>
          <span class="muted">Authorized servers only</span>
        </div>
        <div class="toolbar">
          <button class="btn btn-primary btn-sm" id="ovStartAll">Start All Bots</button>
          <button class="btn btn-danger btn-sm" id="ovStopAll">Stop All Bots</button>
          <button class="btn btn-sm" data-nav="servers">Add Server</button>
          <button class="btn btn-sm" data-nav="profiles">15 Profiles</button>
          <button class="btn btn-sm" data-nav="scripts">Run Script</button>
        </div>
        ${
          data.widgets && data.widgets.length
            ? `<div style="margin-top:14px;border-top:1px solid var(--border);padding-top:10px">
                 <div class="stat-label" style="margin-bottom:6px">Plugin Widgets</div>
                 ${data.widgets.map((w) => `<div style="font-size:12.5px"><strong>${UMB.esc(w.title)}:</strong> <span class="muted">${UMB.esc(w.description || '')}</span></div>`).join('')}
               </div>`
            : ''
        }
      </div>

      <div class="card">
        <div class="card-head">
          <h3 class="card-title">Recent Activity</h3>
          <button class="btn btn-sm btn-ghost" data-nav="logs">View All</button>
        </div>
        <div class="log-box" style="max-height:200px">
          ${
            data.recentLogs.length
              ? data.recentLogs
                  .map((l) => `<div class="log-line"><span class="log-time">${UMB.fmtTime(l.timestamp)}</span><span class="log-${l.level}">${UMB.esc(l.message)}</span></div>`)
                  .join('')
              : '<div class="empty">No activity logs yet.</div>'
          }
        </div>
      </div>
    </div>
  `;

  el.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.onclick = () => UMB.navigate(btn.dataset.nav);
  });
  el.querySelector('#ovStartAll').onclick = async () => {
    try {
      const r = await UMB.api('/bots/start-all', { method: 'POST', body: {} });
      UMB.toast(`Started batch (${r.filter((x) => x.ok).length}/${r.length} connected)`);
      UMB.refresh();
    } catch (e) { UMB.toast(e.message, 'error'); }
  };
  el.querySelector('#ovStopAll').onclick = async () => {
    try {
      const r = await UMB.api('/bots/stop-all', { method: 'POST', body: {} });
      UMB.toast(`Stopped ${r.stopped} bot(s)`);
      UMB.refresh();
    } catch (e) { UMB.toast(e.message, 'error'); }
  };
};

UMB.openCreateBotModal = async () => {
  const [servers, profiles] = await Promise.all([UMB.api('/servers'), UMB.api('/profiles')]);
  UMB.modal.open(
    'Create Minecraft Bot',
    `<form id="createBotForm" class="form-grid">
      <div class="field"><label>Username (3–16 chars)</label><input class="input" name="username" required pattern="[A-Za-z0-9_]{3,16}" placeholder="HelperBot1" /></div>
      <div class="field"><label>Edition</label>
        <select class="select" name="edition" id="newBotEdition">
          <option value="java">Java Edition (Mineflayer)</option>
          <option value="bedrock">Bedrock Edition (bedrock-protocol)</option>
        </select>
      </div>
      <div class="field field-full"><label>Saved Server (optional)</label>
        <select class="select" name="serverId" id="newBotServer">
          <option value="">— Manual host / port —</option>
          ${servers.map((s) => `<option value="${UMB.esc(s.id)}" data-ed="${s.edition}" data-host="${UMB.esc(s.host)}" data-port="${s.port}" data-ver="${UMB.esc(s.version)}">${UMB.esc(s.name)} (${s.edition} ${UMB.esc(s.host)}:${s.port})</option>`).join('')}
        </select>
      </div>
      <div class="field"><label>Server Host</label><input class="input" name="host" id="newBotHost" placeholder="127.0.0.1" /></div>
      <div class="field"><label>Port</label><input class="input" name="port" id="newBotPort" type="number" value="25565" /></div>
      <div class="field"><label>Version (or auto)</label><input class="input" name="version" id="newBotVer" value="auto" /></div>
      <div class="field"><label>Auth Mode</label>
        <select class="select" name="authMode">
          <option value="offline">Offline (authorized servers only)</option>
          <option value="microsoft">Microsoft (official auth)</option>
        </select>
      </div>
      <div class="field field-full"><label>Behaviour Profile</label>
        <select class="select" name="behaviourProfileId">
          ${profiles.map((p) => `<option value="${UMB.esc(p.id)}">${UMB.esc(p.name)} (${UMB.esc(p.category)})</option>`).join('')}
        </select>
      </div>
      <div class="field"><label>Home X</label><input class="input" name="hx" type="number" step="0.1" placeholder="optional" /></div>
      <div class="field"><label>Home Y / Z</label><div style="display:flex;gap:6px"><input class="input" name="hy" type="number" step="0.1" placeholder="Y" /><input class="input" name="hz" type="number" step="0.1" placeholder="Z" /></div></div>
      <div class="field field-full toolbar" style="justify-content:flex-end;margin-top:6px">
        <button type="button" class="btn btn-ghost" data-modal-close>Cancel</button>
        <button type="submit" class="btn btn-primary">Create Bot</button>
      </div>
    </form>`,
    (body) => {
      body.querySelector('[data-modal-close]')?.addEventListener('click', () => UMB.modal.close());
      const edSel = body.querySelector('#newBotEdition');
      const portEl = body.querySelector('#newBotPort');
      const srvSel = body.querySelector('#newBotServer');
      edSel.onchange = () => { if (!srvSel.value) portEl.value = edSel.value === 'bedrock' ? 19132 : 25565; };
      srvSel.onchange = () => {
        const opt = srvSel.selectedOptions[0];
        if (opt && opt.value) {
          edSel.value = opt.dataset.ed;
          body.querySelector('#newBotHost').value = opt.dataset.host;
          portEl.value = opt.dataset.port;
          body.querySelector('#newBotVer').value = opt.dataset.ver;
        }
      };
      body.querySelector('#createBotForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        const payload = {
          username: f.get('username'),
          edition: f.get('edition'),
          serverId: f.get('serverId') || null,
          host: f.get('host') || undefined,
          port: f.get('port') ? Number(f.get('port')) : undefined,
          version: f.get('version') || 'auto',
          authMode: f.get('authMode'),
          behaviourProfileId: f.get('behaviourProfileId') || null,
          home: f.get('hx') !== '' && f.get('hy') !== '' && f.get('hz') !== ''
            ? { x: Number(f.get('hx')), y: Number(f.get('hy')), z: Number(f.get('hz')) }
            : null,
        };
        try {
          await UMB.api('/bots', { method: 'POST', body: payload });
          UMB.modal.close();
          UMB.toast(`Created bot "${payload.username}"`);
          UMB.navigate('bots');
        } catch (err) { UMB.toast(err.message, 'error'); }
      };
    }
  );
};

UMB.views.bots = async (el) => {
  const state = UMB._botFilter || { search: '', edition: 'all', sort: 'created' };
  const qs = new URLSearchParams(state).toString();
  const [bots, groups] = await Promise.all([UMB.api(`/bots?${qs}`), UMB.api('/groups')]);

  el.innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <div class="toolbar" style="justify-content:space-between">
        <div class="toolbar">
          <input class="input" id="botSearch" placeholder="Search bots…" value="${UMB.esc(state.search)}" style="width:200px" />
          <select class="select" id="botEditionFilter" style="width:140px">
            <option value="all" ${state.edition === 'all' ? 'selected' : ''}>All Editions</option>
            <option value="java" ${state.edition === 'java' ? 'selected' : ''}>Java</option>
            <option value="bedrock" ${state.edition === 'bedrock' ? 'selected' : ''}>Bedrock</option>
          </select>
          <select class="select" id="botSort" style="width:140px">
            <option value="created" ${state.sort === 'created' ? 'selected' : ''}>Newest</option>
            <option value="username" ${state.sort === 'username' ? 'selected' : ''}>Username</option>
            <option value="status" ${state.sort === 'status' ? 'selected' : ''}>Status</option>
            <option value="edition" ${state.sort === 'edition' ? 'selected' : ''}>Edition</option>
          </select>
        </div>
        <div class="toolbar">
          <button class="btn btn-sm btn-primary" id="bmStartAll">Start All</button>
          <button class="btn btn-sm btn-danger" id="bmStopAll">Stop All</button>
          <button class="btn btn-sm" id="bmNewGroup">+ Group</button>
        </div>
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Username</th><th>Edition</th><th>Server</th><th>Version</th><th>Status</th><th>Behaviour</th><th>Task</th><th>Last Activity</th><th>Actions</th></tr></thead>
          <tbody>
            ${
              bots.length
                ? bots.map((b) => `
                  <tr>
                    <td><strong><a href="#" data-detail="${UMB.esc(b.id)}">${UMB.esc(b.username)}</a></strong></td>
                    <td>${UMB.badge(b.edition, b.edition)}</td>
                    <td class="mono">${UMB.esc(b.host)}:${b.port}</td>
                    <td class="mono">${UMB.esc(b.version)}</td>
                    <td>${UMB.badge(b.state)}${b.automationPaused ? ' ' + UMB.badge('paused', 'paused') : ''}</td>
                    <td>${UMB.esc(b.behaviourName)}</td>
                    <td class="muted">${UMB.esc(b.currentTask || b.currentActivity)}</td>
                    <td class="muted">${UMB.fmtTime(b.lastActivityAt)}</td>
                    <td>
                      <div class="toolbar" style="gap:4px">
                        ${b.state === 'online'
                          ? `<button class="btn btn-sm btn-danger" data-stop="${b.id}">Stop</button>`
                          : `<button class="btn btn-sm btn-primary" data-start="${b.id}">Start</button>`}
                        <button class="btn btn-sm" data-detail="${b.id}">Detail</button>
                        <button class="btn btn-sm btn-ghost" data-del="${b.id}">✕</button>
                      </div>
                    </td>
                  </tr>`).join('')
                : `<tr><td colspan="9" class="empty">No bots configured yet. Click <strong>+ New Bot</strong> to create your first Java or Bedrock bot.</td></tr>`
            }
          </tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><h3 class="card-title">Bot Groups (${groups.length})</h3></div>
      ${
        groups.length
          ? `<div class="grid grid-3">${groups.map((g) => `
              <div class="card" style="background:var(--bg)">
                <div class="card-head">
                  <strong>${UMB.esc(g.name)}</strong>
                  <span class="badge badge-ok">${g.botIds.length} bot(s)</span>
                </div>
                <p class="muted" style="margin:0 0 10px;font-size:12px">${UMB.esc(g.description || 'No description')}</p>
                <div class="toolbar">
                  <button class="btn btn-sm btn-primary" data-gstart="${g.id}">Start</button>
                  <button class="btn btn-sm btn-danger" data-gstop="${g.id}">Stop</button>
                  <button class="btn btn-sm btn-ghost" data-gdel="${g.id}">Delete</button>
                </div>
              </div>`).join('')}</div>`
          : '<div class="empty">No groups created yet.</div>'
      }
    </div>
  `;

  const applyFilter = () => {
    UMB._botFilter = {
      search: el.querySelector('#botSearch').value,
      edition: el.querySelector('#botEditionFilter').value,
      sort: el.querySelector('#botSort').value,
    };
    UMB.views.bots(el);
  };
  el.querySelector('#botSearch').onchange = applyFilter;
  el.querySelector('#botEditionFilter').onchange = applyFilter;
  el.querySelector('#botSort').onchange = applyFilter;

  el.querySelector('#bmStartAll').onclick = async () => {
    try { await UMB.api('/bots/start-all', { method: 'POST', body: {} }); UMB.refresh(); }
    catch (e) { UMB.toast(e.message, 'error'); }
  };
  el.querySelector('#bmStopAll').onclick = async () => {
    try { await UMB.api('/bots/stop-all', { method: 'POST', body: {} }); UMB.refresh(); }
    catch (e) { UMB.toast(e.message, 'error'); }
  };
  el.querySelector('#bmNewGroup').onclick = () => {
    UMB.modal.open('Create Bot Group', `
      <form id="grpForm" class="form-grid">
        <div class="field field-full"><label>Group Name</label><input class="input" name="name" required /></div>
        <div class="field field-full"><label>Description</label><input class="input" name="description" /></div>
        <div class="field field-full"><label>Members</label>
          ${bots.map((b) => `<label style="display:flex;gap:8px;align-items:center;margin:4px 0"><input type="checkbox" name="botIds" value="${b.id}" /> ${UMB.esc(b.username)} (${b.edition})</label>`).join('') || '<span class="muted">Create bots first</span>'}
        </div>
        <div class="field field-full toolbar" style="justify-content:flex-end">
          <button class="btn btn-primary" type="submit">Create Group</button>
        </div>
      </form>`, (body) => {
      body.querySelector('#grpForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        try {
          await UMB.api('/groups', { method: 'POST', body: { name: f.get('name'), description: f.get('description') || '', botIds: f.getAll('botIds') } });
          UMB.modal.close(); UMB.toast('Group created'); UMB.refresh();
        } catch (err) { UMB.toast(err.message, 'error'); }
      };
    });
  };

  el.querySelectorAll('[data-start]').forEach((btn) => btn.onclick = async () => {
    try { await UMB.api(`/bots/${btn.dataset.start}/start`, { method: 'POST' }); UMB.toast('Bot connected'); UMB.refresh(); }
    catch (e) { UMB.toast(e.message, 'error'); UMB.refresh(); }
  });
  el.querySelectorAll('[data-stop]').forEach((btn) => btn.onclick = async () => {
    try { await UMB.api(`/bots/${btn.dataset.stop}/stop`, { method: 'POST' }); UMB.toast('Bot stopped'); UMB.refresh(); }
    catch (e) { UMB.toast(e.message, 'error'); }
  });
  el.querySelectorAll('[data-del]').forEach((btn) => btn.onclick = async () => {
    if (!confirm('Delete this bot?')) return;
    try { await UMB.api(`/bots/${btn.dataset.del}`, { method: 'DELETE' }); UMB.toast('Bot deleted'); UMB.refresh(); }
    catch (e) { UMB.toast(e.message, 'error'); }
  });
  el.querySelectorAll('[data-detail]').forEach((a) => a.onclick = (e) => {
    e.preventDefault();
    UMB.openBotDetail(a.dataset.detail);
  });
  el.querySelectorAll('[data-gstart]').forEach((b) => b.onclick = async () => { await UMB.api(`/groups/${b.dataset.gstart}/start`, { method: 'POST' }); UMB.refresh(); });
  el.querySelectorAll('[data-gstop]').forEach((b) => b.onclick = async () => { await UMB.api(`/groups/${b.dataset.gstop}/stop`, { method: 'POST' }); UMB.refresh(); });
  el.querySelectorAll('[data-gdel]').forEach((b) => b.onclick = async () => { await UMB.api(`/groups/${b.dataset.gdel}`, { method: 'DELETE' }); UMB.refresh(); });
};

UMB.openBotDetail = async (id) => {
  const b = await UMB.api(`/bots/${id}`);
  UMB.modal.open(
    `${b.username} (${b.edition.toUpperCase()})`,
    `<div class="toolbar" style="margin-bottom:12px">
      ${UMB.badge(b.state)} ${UMB.badge(b.edition, b.edition)}
      <span class="muted mono">${UMB.esc(b.host)}:${b.port} · v${UMB.esc(b.version)}</span>
      <span class="muted">HP: ${b.health ?? '—'} · Food: ${b.food ?? '—'} · Ping: ${b.latencyMs ?? '—'}ms</span>
    </div>
    <div class="toolbar" style="margin-bottom:12px">
      ${b.state === 'online'
        ? `<button class="btn btn-sm btn-danger" id="bdStop">Stop</button><button class="btn btn-sm" id="bdRestart">Restart</button>`
        : `<button class="btn btn-sm btn-primary" id="bdStart">Start</button>`}
      ${b.automationPaused
        ? `<button class="btn btn-sm" id="bdResume">Resume Auto</button>`
        : `<button class="btn btn-sm" id="bdPause">Pause Auto</button>`}
      <button class="btn btn-sm" id="bdScreen">Live Screen / Radar</button>
    </div>
    <form id="bdChatForm" style="display:flex;gap:8px;margin-bottom:12px">
      <input class="input" name="message" placeholder="Send chat message…" />
      <button class="btn btn-primary btn-sm" type="submit">Send</button>
    </form>
    <div class="grid grid-2" style="margin-bottom:12px">
      <div class="card" style="background:var(--bg);padding:10px">
        <div class="stat-label">World</div>
        <div class="mono" style="font-size:12px;margin-top:4px">
          Pos: ${b.world?.position ? `${b.world.position.x}, ${b.world.position.y}, ${b.world.position.z}` : '—'}<br/>
          Dim: ${UMB.esc(b.world?.dimension || '—')} · Biome: ${UMB.esc(b.world?.biome || 'N/A')}<br/>
          Block below: ${UMB.esc(b.world?.blockBelow || 'N/A')}
        </div>
      </div>
      <div class="card" style="background:var(--bg);padding:10px">
        <div class="stat-label">Inventory (${b.inventory?.items?.length || 0} slots)</div>
        ${b.inventory?.note ? `<div class="muted" style="font-size:11px">${UMB.esc(b.inventory.note)}</div>` : ''}
        <div style="font-size:12px;max-height:80px;overflow:auto;margin-top:4px">
          ${(b.inventory?.items || []).slice(0, 12).map((i) => `${UMB.esc(i.name)} ×${i.count}`).join(', ') || '<span class="muted">Empty</span>'}
        </div>
      </div>
    </div>
    <div class="stat-label" style="margin-bottom:4px">Recent Chat & Errors</div>
    <div class="log-box" style="max-height:160px">
      ${(b.chatHistory || []).slice(0, 20).map((c) => `<div class="log-line"><span class="log-time">${UMB.fmtTime(c.createdAt)}</span><span><strong>${UMB.esc(c.sender)}:</strong> ${UMB.esc(c.message)}</span></div>`).join('') || '<div class="muted">No chat history.</div>'}
      ${(b.errorHistory || []).slice(0, 10).map((e) => `<div class="log-line"><span class="log-time">${UMB.fmtTime(e.timestamp)}</span><span class="log-error">${UMB.esc(e.message)}</span></div>`).join('')}
    </div>`,
    (body) => {
      const reload = () => UMB.openBotDetail(id);
      body.querySelector('#bdStart')?.addEventListener('click', async () => { try { await UMB.api(`/bots/${id}/start`, { method: 'POST' }); reload(); UMB.refresh(); } catch (e) { UMB.toast(e.message, 'error'); } });
      body.querySelector('#bdStop')?.addEventListener('click', async () => { await UMB.api(`/bots/${id}/stop`, { method: 'POST' }); reload(); UMB.refresh(); });
      body.querySelector('#bdRestart')?.addEventListener('click', async () => { await UMB.api(`/bots/${id}/restart`, { method: 'POST' }); reload(); UMB.refresh(); });
      body.querySelector('#bdPause')?.addEventListener('click', async () => { await UMB.api(`/bots/${id}/pause`, { method: 'POST' }); reload(); });
      body.querySelector('#bdResume')?.addEventListener('click', async () => { await UMB.api(`/bots/${id}/resume`, { method: 'POST' }); reload(); });
      body.querySelector('#bdScreen')?.addEventListener('click', () => { UMB._worldBotId = id; UMB.modal.close(); UMB.navigate('world'); });
      body.querySelector('#bdChatForm').onsubmit = async (e) => {
        e.preventDefault();
        const msg = new FormData(e.target).get('message');
        try { await UMB.api(`/bots/${id}/chat`, { method: 'POST', body: { message: msg } }); UMB.toast('Sent'); reload(); }
        catch (err) { UMB.toast(err.message, 'error'); }
      };
    }
  );
};

UMB.views.java = async (el) => {
  const { java, matrix } = await UMB.api('/engines');
  el.innerHTML = `
    <div class="notice">Independent Java Edition adapter powered by <strong>mineflayer</strong> + <strong>mineflayer-pathfinder</strong>. Default port <code>${java.defaultPort}</code>.</div>
    <div class="grid grid-2" style="margin-bottom:14px">
      <div class="card">
        <div class="card-head"><h3 class="card-title">Compatible Server Software</h3></div>
        <div class="table-wrap"><table><thead><tr><th>Software</th><th>Status</th><th>Notes</th></tr></thead><tbody>
          ${java.softwareSupport.map((s) => `<tr><td><strong>${UMB.esc(s.name)}</strong></td><td>${UMB.badge(s.status)}</td><td class="muted">${UMB.esc(s.notes)}</td></tr>`).join('')}
        </tbody></table></div>
      </div>
      <div class="card">
        <div class="card-head"><h3 class="card-title">Tested / Recent Versions</h3></div>
        <div style="display:flex;flex-wrap:wrap;gap:6px">
          ${(java.testedVersions.length ? java.testedVersions : java.recentVersions).map((v) => UMB.badge(v, 'java')).join('')}
        </div>
        <ul class="muted" style="font-size:12.5px;margin-top:14px">
          ${java.limitations.map((l) => `<li>${UMB.esc(l)}</li>`).join('')}
        </ul>
      </div>
    </div>
    <div class="card">
      <div class="card-head"><h3 class="card-title">Java vs Bedrock Compatibility Matrix</h3></div>
      <div class="table-wrap"><table><thead><tr><th>Feature</th><th>Java</th><th>Bedrock</th><th>Notes</th></tr></thead><tbody>
        ${matrix.map((m) => `<tr><td>${UMB.esc(m.feature)}</td><td>${UMB.badge(m.java)}</td><td>${UMB.badge(m.bedrock)}</td><td class="muted">${UMB.esc(m.notes)}</td></tr>`).join('')}
      </tbody></table></div>
    </div>
  `;
};

UMB.views.bedrock = async (el) => {
  const { bedrock, matrix } = await UMB.api('/engines');
  el.innerHTML = `
    <div class="notice ${bedrock.available ? '' : 'notice-warn'}">
      Independent Bedrock Edition adapter powered by <strong>bedrock-protocol</strong> (Status: <strong>${bedrock.available ? 'Available' : 'Unavailable — ' + UMB.esc(bedrock.loadError || '')}</strong>). Default UDP port <code>${bedrock.defaultPort}</code>. Never fakes Java feature parity.
    </div>
    <div class="grid grid-2" style="margin-bottom:14px">
      <div class="card">
        <div class="card-head"><h3 class="card-title">Supported Features</h3></div>
        <ul style="margin:0;padding-left:18px;font-size:13px">${bedrock.supportedFeatures.map((f) => `<li>${UMB.esc(f)}</li>`).join('')}</ul>
      </div>
      <div class="card">
        <div class="card-head"><h3 class="card-title">Unsupported Features (Honest Limits)</h3></div>
        <ul style="margin:0;padding-left:18px;font-size:13px;color:#fda4af">${bedrock.unsupportedFeatures.map((f) => `<li>${UMB.esc(f)}</li>`).join('')}</ul>
      </div>
    </div>
    <div class="card" style="margin-bottom:14px">
      <div class="card-head"><h3 class="card-title">Recent Bedrock Protocol Versions</h3></div>
      <div style="display:flex;flex-wrap:wrap;gap:6px">${bedrock.recentVersions.map((v) => UMB.badge(v, 'bedrock')).join('')}</div>
    </div>
    <div class="card">
      <div class="card-head"><h3 class="card-title">Full Compatibility Matrix</h3></div>
      <div class="table-wrap"><table><thead><tr><th>Feature</th><th>Java</th><th>Bedrock</th><th>Notes</th></tr></thead><tbody>
        ${matrix.map((m) => `<tr><td>${UMB.esc(m.feature)}</td><td>${UMB.badge(m.java)}</td><td>${UMB.badge(m.bedrock)}</td><td class="muted">${UMB.esc(m.notes)}</td></tr>`).join('')}
      </tbody></table></div>
    </div>
  `;
};

UMB.views.servers = async (el) => {
  const servers = await UMB.api('/servers');
  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h3 class="card-title">Authorized Server Profiles (${servers.length})</h3><button class="btn btn-primary btn-sm" id="addSrvBtn">+ Add Server</button></div>
      <div class="table-wrap"><table><thead><tr><th>Name</th><th>Edition</th><th>Address</th><th>Version</th><th>Software</th><th>Auth Mode</th><th>Actions</th></tr></thead><tbody>
        ${servers.length ? servers.map((s) => `
          <tr>
            <td><strong>${UMB.esc(s.name)}</strong></td>
            <td>${UMB.badge(s.edition, s.edition)}</td>
            <td class="mono">${UMB.esc(s.host)}:${s.port}</td>
            <td class="mono">${UMB.esc(s.version)}</td>
            <td>${UMB.esc(s.software)}</td>
            <td>${UMB.esc(s.authMode)}</td>
            <td><button class="btn btn-sm btn-danger" data-sdel="${s.id}">Delete</button></td>
          </tr>`).join('') : '<tr><td colspan="7" class="empty">No servers saved yet.</td></tr>'}
      </tbody></table></div>
    </div>
  `;
  el.querySelector('#addSrvBtn').onclick = () => {
    UMB.modal.open('Add Server Profile', `
      <form id="srvForm" class="form-grid">
        <div class="field"><label>Name</label><input class="input" name="name" required placeholder="Local Paper Test" /></div>
        <div class="field"><label>Edition</label><select class="select" name="edition" id="srvEd"><option value="java">Java</option><option value="bedrock">Bedrock</option></select></div>
        <div class="field"><label>Host</label><input class="input" name="host" required placeholder="127.0.0.1" /></div>
        <div class="field"><label>Port</label><input class="input" name="port" id="srvPort" type="number" value="25565" required /></div>
        <div class="field"><label>Version</label><input class="input" name="version" value="auto" /></div>
        <div class="field"><label>Software</label><input class="input" name="software" value="paper" /></div>
        <div class="field field-full"><label>Auth Mode</label><select class="select" name="authMode"><option value="offline">Offline (explicitly authorized servers only)</option><option value="microsoft">Microsoft</option></select></div>
        <div class="field field-full toolbar" style="justify-content:flex-end"><button class="btn btn-primary" type="submit">Save Server</button></div>
      </form>`, (body) => {
      body.querySelector('#srvEd').onchange = (e) => { body.querySelector('#srvPort').value = e.target.value === 'bedrock' ? 19132 : 25565; };
      body.querySelector('#srvForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        try {
          await UMB.api('/servers', { method: 'POST', body: Object.fromEntries(f.entries()) });
          UMB.modal.close(); UMB.toast('Server saved'); UMB.refresh();
        } catch (err) { UMB.toast(err.message, 'error'); }
      };
    });
  };
  el.querySelectorAll('[data-sdel]').forEach((b) => b.onclick = async () => {
    await UMB.api(`/servers/${b.dataset.sdel}`, { method: 'DELETE' }); UMB.refresh();
  });
};

UMB.views.profiles = async (el) => {
  const profiles = await UMB.api('/profiles');
  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h3 class="card-title">Behaviour Profiles (${profiles.length})</h3><button class="btn btn-primary btn-sm" id="addProfBtn">+ Custom Profile</button></div>
      <div class="grid grid-3">
        ${profiles.map((p) => `
          <div class="card" style="background:var(--bg)">
            <div class="card-head">
              <strong>${UMB.esc(p.name)}</strong>
              ${UMB.badge(p.isBuiltin ? 'built-in' : 'custom', p.isBuiltin ? 'ok' : 'bedrock')}
            </div>
            <p class="muted" style="font-size:12px;margin:0 0 10px">${UMB.esc(p.description)}</p>
            <div class="toolbar">
              <button class="btn btn-sm" data-pedit="${p.id}">Edit JSON</button>
              <button class="btn btn-sm btn-ghost" data-pdup="${p.id}">Duplicate</button>
              ${p.isBuiltin ? '' : `<button class="btn btn-sm btn-danger" data-pdel="${p.id}">Delete</button>`}
            </div>
          </div>`).join('')}
      </div>
    </div>
  `;
  el.querySelector('#addProfBtn').onclick = () => {
    UMB.modal.open('New Behaviour Profile', `
      <form id="npForm" class="form-grid">
        <div class="field"><label>Name</label><input class="input" name="name" required /></div>
        <div class="field"><label>Category</label><input class="input" name="category" value="custom" /></div>
        <div class="field field-full"><label>Description</label><input class="input" name="description" /></div>
        <div class="field field-full"><label>Settings JSON</label><textarea class="textarea" name="settings">{"autoEat": true, "antiIdle": true}</textarea></div>
        <div class="field field-full toolbar" style="justify-content:flex-end"><button class="btn btn-primary" type="submit">Create</button></div>
      </form>`, (body) => {
      body.querySelector('#npForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        try {
          await UMB.api('/profiles', { method: 'POST', body: { name: f.get('name'), category: f.get('category'), description: f.get('description'), settings: JSON.parse(f.get('settings')) } });
          UMB.modal.close(); UMB.toast('Profile created'); UMB.refresh();
        } catch (err) { UMB.toast(err.message, 'error'); }
      };
    });
  };
  el.querySelectorAll('[data-pedit]').forEach((b) => b.onclick = () => {
    const p = profiles.find((x) => x.id === b.dataset.pedit);
    UMB.modal.open(`Edit: ${p.name}`, `
      <form id="epForm" class="form-grid">
        <div class="field field-full"><label>Description</label><input class="input" name="description" value="${UMB.esc(p.description)}" /></div>
        <div class="field field-full"><label>Settings JSON</label><textarea class="textarea" style="min-height:200px" name="settings">${UMB.esc(JSON.stringify(p.settings, null, 2))}</textarea></div>
        <div class="field field-full toolbar" style="justify-content:flex-end"><button class="btn btn-primary" type="submit">Save Changes</button></div>
      </form>`, (body) => {
      body.querySelector('#epForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        try {
          await UMB.api(`/profiles/${p.id}`, { method: 'PATCH', body: { description: f.get('description'), settings: JSON.parse(f.get('settings')) } });
          UMB.modal.close(); UMB.toast('Profile updated'); UMB.refresh();
        } catch (err) { UMB.toast(err.message, 'error'); }
      };
    });
  });
  el.querySelectorAll('[data-pdup]').forEach((b) => b.onclick = async () => {
    try { await UMB.api(`/profiles/${b.dataset.pdup}/duplicate`, { method: 'POST', body: {} }); UMB.toast('Duplicated'); UMB.refresh(); }
    catch (e) { UMB.toast(e.message, 'error'); }
  });
  el.querySelectorAll('[data-pdel]').forEach((b) => b.onclick = async () => {
    await UMB.api(`/profiles/${b.dataset.pdel}`, { method: 'DELETE' }); UMB.refresh();
  });
};
