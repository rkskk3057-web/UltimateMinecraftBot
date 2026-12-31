'use strict';

window.UMB.views = window.UMB.views || {};

UMB.views.movement = async (el) => {
  const [bots, groups] = await Promise.all([UMB.api('/bots'), UMB.api('/groups')]);
  el.innerHTML = `
    <div class="grid grid-2">
      <div class="card">
        <div class="card-head"><h3 class="card-title">Target Bot or Group</h3></div>
        <div class="form-grid" style="margin-bottom:14px">
          <div class="field field-full"><label>Control Target</label>
            <select class="select" id="mvTarget">
              <optgroup label="Individual Bots">
                ${bots.map((b) => `<option value="bot:${b.id}">${UMB.esc(b.username)} (${b.edition} · ${b.state})</option>`).join('')}
              </optgroup>
              <optgroup label="Bot Groups">
                ${groups.map((g) => `<option value="group:${g.id}">Group: ${UMB.esc(g.name)} (${g.botIds.length})</option>`).join('')}
              </optgroup>
            </select>
          </div>
        </div>
        <div class="dpad">
          <div></div><button class="btn" data-mv="forward">▲ W</button><div></div>
          <button class="btn" data-mv="left">◀ A</button><button class="btn btn-danger" data-mv="stop">■ STOP</button><button class="btn" data-mv="right">▶ D</button>
          <div></div><button class="btn" data-mv="back">▼ S</button><div></div>
        </div>
        <div class="toolbar" style="justify-content:center;margin-top:12px">
          <button class="btn btn-sm" data-mv="jump">Jump</button>
          <button class="btn btn-sm" data-mv="sprint">Sprint</button>
          <button class="btn btn-sm" data-mv="sneak">Sneak</button>
          <button class="btn btn-sm btn-primary" data-mv="home">Return Home</button>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h3 class="card-title">Navigation &amp; Follow</h3></div>
        <form id="gotoForm" class="form-grid" style="margin-bottom:14px">
          <div class="field"><label>X</label><input class="input" name="x" type="number" step="0.5" required /></div>
          <div class="field"><label>Y</label><input class="input" name="y" type="number" step="0.5" required /></div>
          <div class="field"><label>Z</label><input class="input" name="z" type="number" step="0.5" required /></div>
          <div class="field" style="display:flex;align-items:flex-end"><button class="btn btn-primary" type="submit" style="width:100%">Go To Coords</button></div>
        </form>
        <form id="followForm" class="form-grid">
          <div class="field"><label>Player Username</label><input class="input" name="target" required placeholder="Steve" /></div>
          <div class="field"><label>Distance</label><input class="input" name="distance" type="number" value="3" min="1" max="24" /></div>
          <div class="field field-full toolbar">
            <button class="btn btn-primary btn-sm" type="submit">Follow Player</button>
            <button class="btn btn-ghost btn-sm" type="button" id="unfollowBtn">Stop Following</button>
          </div>
        </form>
      </div>
    </div>
  `;

  const sendMove = async (payload) => {
    const val = el.querySelector('#mvTarget').value;
    if (!val) return UMB.toast('Create a bot first', 'error');
    const [kind, id] = val.split(':');
    const path = kind === 'group' ? `/groups/${id}/movement` : `/bots/${id}/movement`;
    try {
      await UMB.api(path, { method: 'POST', body: payload });
      UMB.toast(`Sent "${payload.action}"`);
    } catch (e) { UMB.toast(e.message, 'error'); }
  };

  el.querySelectorAll('[data-mv]').forEach((b) => {
    b.onclick = () => sendMove({ action: b.dataset.mv, active: true, durationMs: 1200 });
  });
  el.querySelector('#gotoForm').onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    sendMove({ action: 'goto', x: Number(f.get('x')), y: Number(f.get('y')), z: Number(f.get('z')) });
  };
  el.querySelector('#followForm').onsubmit = (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    sendMove({ action: 'follow', target: f.get('target'), distance: Number(f.get('distance')) });
  };
  el.querySelector('#unfollowBtn').onclick = () => sendMove({ action: 'unfollow' });
};

UMB.views.survival = async (el) => {
  const bots = await UMB.api('/bots');
  const aiLogs = await UMB.api('/ai/decisions?limit=25');
  el.innerHTML = `
    <div class="notice">Survival automation tasks (eat, collect, craft, fish) require <strong>Java Edition</strong>. Bedrock bots honestly return <code>UNSUPPORTED_CAPABILITY</code> for unsupported actions.</div>
    <div class="grid grid-2">
      <div class="card">
        <div class="card-head"><h3 class="card-title">Queue Survival Task</h3></div>
        <form id="survTaskForm" class="form-grid">
          <div class="field"><label>Bot</label><select class="select" name="botId">${bots.map((b) => `<option value="${b.id}">${UMB.esc(b.username)} (${b.edition})</option>`).join('')}</select></div>
          <div class="field"><label>Action</label>
            <select class="select" name="type">
              <option value="eat">Auto Eat Food</option>
              <option value="collect">Collect Nearby Item</option>
              <option value="inventory_report">Categorize Inventory Report</option>
              <option value="craft">Craft Item (Java)</option>
              <option value="fish">Fish Once (Java)</option>
              <option value="home">Return Home</option>
            </select>
          </div>
          <div class="field"><label>Item Name (for craft)</label><input class="input" name="itemName" placeholder="crafting_table" /></div>
          <div class="field"><label>Priority (1-10)</label><input class="input" name="priority" type="number" min="1" max="10" value="5" /></div>
          <div class="field field-full"><button class="btn btn-primary" type="submit">Enqueue Task</button></div>
        </form>
      </div>
      <div class="card">
        <div class="card-head"><h3 class="card-title">AI Behaviour Decision Log</h3></div>
        <div class="log-box" style="max-height:240px">
          ${aiLogs.length ? aiLogs.map((d) => `<div class="log-line"><span class="log-time">${UMB.fmtTime(d.createdAt)}</span><span><strong>${UMB.esc(d.ruleName)}</strong> → ${UMB.esc(d.decision)} <span class="muted">(${UMB.esc(d.reason)})</span></span></div>`).join('') : '<div class="empty">No AI decisions logged yet.</div>'}
        </div>
      </div>
    </div>
  `;
  el.querySelector('#survTaskForm').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const type = f.get('type');
    try {
      await UMB.api('/tasks', {
        method: 'POST',
        body: {
          botId: f.get('botId'),
          type,
          label: `Survival: ${type}`,
          priority: Number(f.get('priority')),
          payload: type === 'craft' ? { itemName: f.get('itemName'), count: 1 } : {},
        },
      });
      UMB.toast('Survival task queued');
    } catch (err) { UMB.toast(err.message, 'error'); }
  };
};

UMB.views.chat = async (el) => {
  const [{ enabled, rules }, history] = await Promise.all([UMB.api('/chat/rules'), UMB.api('/chat/history?limit=40')]);
  el.innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <div class="card-head">
        <h3 class="card-title">Chat Automation Rules</h3>
        <div class="toolbar">
          <button class="btn btn-sm ${enabled ? 'btn-primary' : ''}" id="chatToggle">${enabled ? 'Automation: ON' : 'Automation: OFF'}</button>
          <button class="btn btn-sm btn-primary" id="addChatRule">+ New Rule</button>
        </div>
      </div>
      <div class="table-wrap"><table><thead><tr><th>Name</th><th>Type</th><th>Trigger</th><th>Template</th><th>Cooldown</th><th>Status</th><th>Actions</th></tr></thead><tbody>
        ${rules.map((r) => `
          <tr>
            <td><strong>${UMB.esc(r.name)}</strong></td>
            <td>${UMB.badge(r.ruleType, 'bedrock')}</td>
            <td class="mono">${UMB.esc(r.triggerPattern || '—')}</td>
            <td>${UMB.esc(r.responseTemplate || '—')}</td>
            <td>${Math.round(r.cooldownMs / 1000)}s</td>
            <td>${UMB.badge(r.enabled ? 'on' : 'off', r.enabled ? 'ok' : 'offline')}</td>
            <td>
              <button class="btn btn-sm" data-ctog="${r.id}" data-en="${r.enabled}">${r.enabled ? 'Disable' : 'Enable'}</button>
              <button class="btn btn-sm btn-danger" data-cdel="${r.id}">✕</button>
            </td>
          </tr>`).join('')}
      </tbody></table></div>
    </div>
    <div class="card">
      <div class="card-head"><h3 class="card-title">Chat History</h3></div>
      <div class="log-box" style="max-height:240px">
        ${history.length ? history.map((c) => `<div class="log-line"><span class="log-time">${UMB.fmtTime(c.createdAt)}</span><span class="badge badge-${c.direction === 'out' ? 'ok' : 'offline'}">${c.direction}</span><span><strong>${UMB.esc(c.sender)}:</strong> ${UMB.esc(c.message)}</span></div>`).join('') : '<div class="empty">No chat messages recorded yet.</div>'}
      </div>
    </div>
  `;
  el.querySelector('#chatToggle').onclick = async () => { await UMB.api('/chat/toggle', { method: 'POST', body: { enabled: !enabled } }); UMB.refresh(); };
  el.querySelector('#addChatRule').onclick = () => {
    UMB.modal.open('New Chat Rule', `
      <form id="crForm" class="form-grid">
        <div class="field"><label>Name</label><input class="input" name="name" required /></div>
        <div class="field"><label>Type</label><select class="select" name="ruleType"><option value="auto_reply">Auto Reply</option><option value="welcome">Welcome</option><option value="command_trigger">Command Trigger</option><option value="interval">Interval (min 30s)</option><option value="filter">Filter</option></select></div>
        <div class="field"><label>Trigger Pattern</label><input class="input" name="triggerPattern" placeholder="!help" /></div>
        <div class="field"><label>Match Mode</label><select class="select" name="matchMode"><option value="contains">Contains</option><option value="exact">Exact</option><option value="starts_with">Starts With</option><option value="regex">Regex</option></select></div>
        <div class="field field-full"><label>Response Template ({player}, {bot})</label><input class="input" name="responseTemplate" placeholder="Hi {player}!" /></div>
        <div class="field"><label>Player Filter (optional)</label><input class="input" name="playerFilter" /></div>
        <div class="field"><label>Cooldown (ms)</label><input class="input" name="cooldownMs" type="number" value="5000" min="1000" /></div>
        <div class="field field-full toolbar" style="justify-content:flex-end"><button class="btn btn-primary" type="submit">Save Rule</button></div>
      </form>`, (body) => {
      body.querySelector('#crForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        try {
          await UMB.api('/chat/rules', { method: 'POST', body: { ...Object.fromEntries(f.entries()), cooldownMs: Number(f.get('cooldownMs')), enabled: true } });
          UMB.modal.close(); UMB.toast('Chat rule added'); UMB.refresh();
        } catch (err) { UMB.toast(err.message, 'error'); }
      };
    });
  };
  el.querySelectorAll('[data-ctog]').forEach((b) => b.onclick = async () => {
    await UMB.api(`/chat/rules/${b.dataset.ctog}`, { method: 'PATCH', body: { enabled: b.dataset.en !== 'true' } }); UMB.refresh();
  });
  el.querySelectorAll('[data-cdel]').forEach((b) => b.onclick = async () => {
    await UMB.api(`/chat/rules/${b.dataset.cdel}`, { method: 'DELETE' }); UMB.refresh();
  });
};

UMB.views.events = async (el) => {
  const { supportedEvents, rules } = await UMB.api('/events/rules');
  el.innerHTML = `
    <div class="card">
      <div class="card-head"><h3 class="card-title">Event Automation Rules (${rules.length})</h3><button class="btn btn-primary btn-sm" id="addEvBtn">+ Event Rule</button></div>
      <div class="table-wrap"><table><thead><tr><th>Name</th><th>Event</th><th>Action</th><th>Cooldown</th><th>Status</th><th>Actions</th></tr></thead><tbody>
        ${rules.map((r) => `
          <tr>
            <td><strong>${UMB.esc(r.name)}</strong></td>
            <td class="mono">${UMB.esc(r.eventName)}</td>
            <td>${UMB.badge(r.actionType, 'java')}</td>
            <td>${Math.round(r.cooldownMs / 1000)}s</td>
            <td>${UMB.badge(r.enabled ? 'on' : 'off', r.enabled ? 'ok' : 'offline')}</td>
            <td>
              <button class="btn btn-sm" data-etog="${r.id}" data-en="${r.enabled}">${r.enabled ? 'Disable' : 'Enable'}</button>
              <button class="btn btn-sm btn-danger" data-edel="${r.id}">✕</button>
            </td>
          </tr>`).join('')}
      </tbody></table></div>
    </div>
  `;
  el.querySelector('#addEvBtn').onclick = () => {
    UMB.modal.open('New Event Rule', `
      <form id="erForm" class="form-grid">
        <div class="field"><label>Name</label><input class="input" name="name" required /></div>
        <div class="field"><label>Event Trigger</label><select class="select" name="eventName">${supportedEvents.map((e) => `<option value="${e}">${e}</option>`).join('')}</select></div>
        <div class="field"><label>Action Type</label><select class="select" name="actionType"><option value="log">Log Message</option><option value="chat">Send Chat</option><option value="goHome">Return Home</option><option value="stopMovement">Stop Movement</option><option value="pauseAutomation">Pause Automation</option><option value="resumeAutomation">Resume Automation</option></select></div>
        <div class="field"><label>Cooldown (ms)</label><input class="input" name="cooldownMs" type="number" value="3000" min="500" /></div>
        <div class="field field-full"><label>Action Message (for log/chat)</label><input class="input" name="message" placeholder="{bot} triggered {event}" /></div>
        <div class="field field-full toolbar" style="justify-content:flex-end"><button class="btn btn-primary" type="submit">Save Rule</button></div>
      </form>`, (body) => {
      body.querySelector('#erForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        try {
          await UMB.api('/events/rules', {
            method: 'POST',
            body: {
              name: f.get('name'),
              eventName: f.get('eventName'),
              actionType: f.get('actionType'),
              cooldownMs: Number(f.get('cooldownMs')),
              actionPayload: { message: f.get('message') || '' },
              enabled: true,
            },
          });
          UMB.modal.close(); UMB.toast('Event rule saved'); UMB.refresh();
        } catch (err) { UMB.toast(err.message, 'error'); }
      };
    });
  };
  el.querySelectorAll('[data-etog]').forEach((b) => b.onclick = async () => {
    await UMB.api(`/events/rules/${b.dataset.etog}`, { method: 'PATCH', body: { enabled: b.dataset.en !== 'true' } }); UMB.refresh();
  });
  el.querySelectorAll('[data-edel]').forEach((b) => b.onclick = async () => {
    await UMB.api(`/events/rules/${b.dataset.edel}`, { method: 'DELETE' }); UMB.refresh();
  });
};

UMB.views.world = async (el) => {
  const bots = await UMB.api('/bots');
  if (!bots.length) {
    el.innerHTML = `<div class="card empty">Create a bot to inspect live world awareness.</div>`;
    return;
  }
  const selectedId = UMB._worldBotId && bots.some((b) => b.id === UMB._worldBotId) ? UMB._worldBotId : bots[0].id;
  const world = await UMB.api(`/bots/${selectedId}/world`);
  el.innerHTML = `
    <div class="card" style="margin-bottom:14px">
      <div class="toolbar">
        <label class="muted">Select Bot:</label>
        <select class="select" id="worldBotSel" style="width:240px">${bots.map((b) => `<option value="${b.id}" ${b.id === selectedId ? 'selected' : ''}>${UMB.esc(b.username)} (${b.edition} · ${b.state})</option>`).join('')}</select>
        <button class="btn btn-sm" id="worldRefresh">Refresh</button>
      </div>
    </div>
    ${world.note ? `<div class="notice">${UMB.esc(world.note)}</div>` : ''}
    <div class="grid grid-4" style="margin-bottom:14px">
      <div class="stat-card"><div class="stat-label">Position</div><div class="stat-value mono" style="font-size:18px">${world.position ? `${world.position.x}, ${world.position.y}, ${world.position.z}` : '—'}</div></div>
      <div class="stat-card"><div class="stat-label">Dimension</div><div class="stat-value" style="font-size:18px">${UMB.esc(world.dimension || '—')}</div></div>
      <div class="stat-card"><div class="stat-label">Biome</div><div class="stat-value" style="font-size:18px">${UMB.esc(world.biome || 'N/A')}</div></div>
      <div class="stat-card"><div class="stat-label">Block Below</div><div class="stat-value mono" style="font-size:16px">${UMB.esc(world.blockBelow || 'N/A')}</div></div>
    </div>
    <div class="grid grid-2">
      <div class="card"><div class="card-head"><h3 class="card-title">Nearby Players (${world.players?.length || 0})</h3></div>
        <div class="table-wrap"><table><thead><tr><th>Username</th><th>Distance</th><th>Coords</th></tr></thead><tbody>
          ${(world.players || []).map((p) => `<tr><td>${UMB.esc(p.username)}</td><td>${p.distance ?? '—'}m</td><td class="mono">${p.position ? `${p.position.x}, ${p.position.y}, ${p.position.z}` : '—'}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">None visible.</td></tr>'}
        </tbody></table></div>
      </div>
      <div class="card"><div class="card-head"><h3 class="card-title">Nearby Entities (${world.entities?.length || 0})</h3></div>
        <div class="table-wrap"><table><thead><tr><th>Name</th><th>Type</th><th>Distance</th></tr></thead><tbody>
          ${(world.entities || []).map((e) => `<tr><td>${UMB.esc(e.name)}</td><td>${UMB.esc(e.type)}</td><td>${e.distance ?? '—'}m</td></tr>`).join('') || '<tr><td colspan="3" class="empty">None nearby.</td></tr>'}
        </tbody></table></div>
      </div>
    </div>
  `;
  el.querySelector('#worldBotSel').onchange = (e) => { UMB._worldBotId = e.target.value; UMB.views.world(el); };
  el.querySelector('#worldRefresh').onclick = () => UMB.views.world(el);
};

UMB.views.tasks = async (el) => {
  const [{ stats, items }, bots] = await Promise.all([UMB.api('/tasks'), UMB.api('/bots')]);
  el.innerHTML = `
    <div class="grid grid-stats" style="margin-bottom:14px">
      <div class="stat-card"><div class="stat-label">Queued</div><div class="stat-value">${stats.queued}</div></div>
      <div class="stat-card"><div class="stat-label">Running</div><div class="stat-value">${stats.running}</div></div>
      <div class="stat-card"><div class="stat-label">Paused</div><div class="stat-value">${stats.paused}</div></div>
      <div class="stat-card"><div class="stat-label">Completed</div><div class="stat-value" style="color:var(--green-bright)">${stats.completed}</div></div>
      <div class="stat-card"><div class="stat-label">Failed</div><div class="stat-value" style="color:var(--danger)">${stats.failed}</div></div>
    </div>
    <div class="card">
      <div class="card-head"><h3 class="card-title">Task Queue</h3><button class="btn btn-primary btn-sm" id="addTaskBtn">+ Queue Task</button></div>
      <div class="table-wrap"><table><thead><tr><th>Label</th><th>Type</th><th>Bot</th><th>Priority</th><th>Status</th><th>Error / Result</th><th>Actions</th></tr></thead><tbody>
        ${items.length ? items.map((t) => `
          <tr>
            <td><strong>${UMB.esc(t.label)}</strong></td>
            <td class="mono">${UMB.esc(t.type)}</td>
            <td class="mono">${UMB.esc(t.botId)}</td>
            <td>${t.priority}</td>
            <td>${UMB.badge(t.status)}</td>
            <td class="muted" style="max-width:220px;overflow:hidden;text-overflow:ellipsis">${UMB.esc(t.errorMessage || (t.result ? JSON.stringify(t.result) : '—'))}</td>
            <td>
              ${t.status === 'queued' ? `<button class="btn btn-sm" data-tpause="${t.id}">Pause</button>` : ''}
              ${t.status === 'paused' ? `<button class="btn btn-sm" data-tresume="${t.id}">Resume</button>` : ''}
              ${['queued', 'paused'].includes(t.status) ? `<button class="btn btn-sm btn-danger" data-tcancel="${t.id}">Cancel</button>` : ''}
            </td>
          </tr>`).join('') : '<tr><td colspan="7" class="empty">No tasks in queue.</td></tr>'}
      </tbody></table></div>
    </div>
  `;
  el.querySelector('#addTaskBtn').onclick = () => {
    UMB.modal.open('Queue New Task', `
      <form id="tkForm" class="form-grid">
        <div class="field"><label>Bot</label><select class="select" name="botId">${bots.map((b) => `<option value="${b.id}">${UMB.esc(b.username)}</option>`).join('')}</select></div>
        <div class="field"><label>Type</label><select class="select" name="type"><option value="wait">Wait</option><option value="chat">Send Chat</option><option value="home">Return Home</option><option value="inventory_report">Inventory Report</option><option value="eat">Eat Food</option></select></div>
        <div class="field"><label>Label</label><input class="input" name="label" required value="Scheduled task" /></div>
        <div class="field"><label>Priority</label><input class="input" name="priority" type="number" min="1" max="10" value="5" /></div>
        <div class="field field-full"><label>Payload JSON</label><textarea class="textarea" name="payload">{}</textarea></div>
        <div class="field field-full toolbar" style="justify-content:flex-end"><button class="btn btn-primary" type="submit">Enqueue</button></div>
      </form>`, (body) => {
      body.querySelector('#tkForm').onsubmit = async (e) => {
        e.preventDefault();
        const f = new FormData(e.target);
        try {
          await UMB.api('/tasks', { method: 'POST', body: { botId: f.get('botId'), type: f.get('type'), label: f.get('label'), priority: Number(f.get('priority')), payload: JSON.parse(f.get('payload') || '{}') } });
          UMB.modal.close(); UMB.toast('Task queued'); UMB.refresh();
        } catch (err) { UMB.toast(err.message, 'error'); }
      };
    });
  };
  el.querySelectorAll('[data-tpause]').forEach((b) => b.onclick = async () => { await UMB.api(`/tasks/${b.dataset.tpause}/pause`, { method: 'POST' }); UMB.refresh(); });
  el.querySelectorAll('[data-tresume]').forEach((b) => b.onclick = async () => { await UMB.api(`/tasks/${b.dataset.tresume}/resume`, { method: 'POST' }); UMB.refresh(); });
  el.querySelectorAll('[data-tcancel]').forEach((b) => b.onclick = async () => { await UMB.api(`/tasks/${b.dataset.tcancel}/cancel`, { method: 'POST' }); UMB.refresh(); });
};
