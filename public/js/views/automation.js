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
  const [bots, aiLogs, aiProvider] = await Promise.all([
    UMB.api('/bots'),
    UMB.api('/ai/decisions?limit=25'),
    UMB.api('/ai/provider'),
  ]);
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
    <div class="card" style="margin-top:14px">
      <div class="card-head"><h3 class="card-title">Optional AI Strategy Adviser</h3><span class="badge badge-${aiProvider.available ? 'online' : 'offline'}">${UMB.esc(aiProvider.provider)}${aiProvider.model ? ` · ${UMB.esc(aiProvider.model)}` : ''}</span></div>
      <p class="muted">${UMB.esc(aiProvider.message)}</p>
      ${aiProvider.providers?.length > 1 ? `<p class="muted">Fallback order: ${aiProvider.providers.map((provider) => `${UMB.esc(provider.provider)} (${UMB.esc(provider.model)})`).join(' → ')}</p>` : ''}
      <p class="muted">Local safety limit: ${Number(aiProvider.maxRequestsPerHour) || 20} requests per hour. Provider pricing/free quotas are separate and can change.</p>
      <p class="muted">One request is sent only when you submit. With a bot selected, only edition, online state, health, hunger, position, dimension, and biome are shared. Chat, inventory, server address, credentials, and automatic control are not shared.</p>
      <form id="aiAdviceForm" class="form-grid">
        <div class="field"><label>Bot context (optional)</label><select class="select" name="botId"><option value="">No bot context</option>${bots.map((bot) => `<option value="${UMB.esc(bot.id)}">${UMB.esc(bot.username)} (${UMB.esc(bot.edition)})</option>`).join('')}</select></div>
        <div class="field field-full"><label for="aiAdviceQuestion">What do you want advice about?</label><textarea class="textarea" id="aiAdviceQuestion" name="question" maxlength="2000" rows="3" required placeholder="How can I make this Java bot safer when exploring at night?"></textarea></div>
        <div class="field field-full"><button class="btn btn-primary" type="submit" ${aiProvider.available ? '' : 'disabled'}>Ask for advice</button></div>
      </form>
      <pre id="aiAdviceResult" class="log-box hidden" role="status" aria-live="polite" style="white-space:pre-wrap"></pre>
    </div>
  `;
  el.querySelector('#aiAdviceForm').onsubmit = async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    const result = el.querySelector('#aiAdviceResult');
    const values = new FormData(form);
    button.disabled = true;
    result.classList.remove('hidden');
    result.textContent = 'Waiting for the selected AI provider…';
    try {
      const response = await UMB.api('/ai/advice', {
        method: 'POST',
        body: {
          question: values.get('question'),
          ...(values.get('botId') ? { botId: values.get('botId') } : {}),
        },
      });
      result.textContent = `${response.provider} · ${response.model}\n\n${response.advice}`;
    } catch (err) {
      result.textContent = err.message;
      UMB.toast(err.message, 'error');
    } finally {
      button.disabled = false;
    }
  };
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

const RADAR_HOSTILES = /blaze|cave_spider|creeper|drowned|elder_guardian|endermite|evoker|ghast|guardian|hoglin|husk|magma_cube|phantom|piglin_brute|pillager|ravager|shulker|silverfish|skeleton|slime|spider|stray|vex|vindicator|witch|wither_skeleton|warden|zoglin|zombie/i;

function getRadarContacts(world, options) {
  const origin = world.position;
  if (!origin) return [];
  const players = world.players || [];
  const playerNames = new Set(players.map((player) => player.username));
  const contacts = [];

  if (options.players) {
    for (const player of players) {
      if (!player.position) continue;
      contacts.push({ name: player.username, type: 'player', position: player.position, category: 'player' });
    }
  }
  if (options.entities) {
    for (const entity of world.entities || []) {
      if (!entity.position || entity.type === 'player' || playerNames.has(entity.name)) continue;
      const label = `${entity.name || ''} ${entity.type || ''}`;
      const category = /item|experience_orb/i.test(label) ? 'item' : RADAR_HOSTILES.test(label) ? 'hostile' : 'neutral';
      contacts.push({ name: entity.name || entity.type || 'entity', type: entity.type || 'unknown', position: entity.position, category });
    }
  }

  return contacts
    .map((contact) => {
      const dx = Number(contact.position.x) - Number(origin.x);
      const dz = Number(contact.position.z) - Number(origin.z);
      return { ...contact, dx, dz, distance: Math.hypot(dx, dz) };
    })
    .filter((contact) => Number.isFinite(contact.distance) && contact.distance <= options.range);
}

function drawWorldRadar(canvas, world, options) {
  if (!canvas) return;
  const size = canvas.getBoundingClientRect().width;
  if (!size) return;
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.round(size * scale);
  canvas.height = Math.round(size * scale);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.clearRect(0, 0, size, size);

  const center = size / 2;
  const radius = size * 0.43;
  ctx.fillStyle = '#0b1218';
  ctx.beginPath();
  ctx.arc(center, center, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(74, 222, 128, 0.34)';
  ctx.lineWidth = 1;
  for (const fraction of [1 / 3, 2 / 3, 1]) {
    ctx.beginPath();
    ctx.arc(center, center, radius * fraction, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.setLineDash([3, 5]);
  ctx.beginPath();
  ctx.moveTo(center - radius, center);
  ctx.lineTo(center + radius, center);
  ctx.moveTo(center, center - radius);
  ctx.lineTo(center, center + radius);
  ctx.stroke();
  ctx.setLineDash([]);

  const yaw = Number(world.yaw) || 0;
  const toScreen = (point) => {
    const dx = Number(point.x) - Number(world.position?.x);
    const dz = Number(point.z) - Number(world.position?.z);
    const right = dx * Math.cos(yaw) + dz * Math.sin(yaw);
    const forward = -dx * Math.sin(yaw) + dz * Math.cos(yaw);
    return {
      x: center + (right / options.range) * radius,
      y: center - (forward / options.range) * radius,
      distance: Math.hypot(dx, dz),
    };
  };

  ctx.save();
  ctx.beginPath();
  ctx.arc(center, center, radius, 0, Math.PI * 2);
  ctx.clip();
  const path = world.pathfinding?.path || [];
  if (path.length > 1 && world.position) {
    ctx.beginPath();
    let penDown = false;
    for (const point of path) {
      const plotted = toScreen(point);
      if (plotted.distance > options.range) {
        penDown = false;
        continue;
      }
      if (penDown) ctx.lineTo(plotted.x, plotted.y);
      else ctx.moveTo(plotted.x, plotted.y);
      penDown = true;
    }
    ctx.strokeStyle = '#c4b5fd';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  const colors = { player: '#38bdf8', hostile: '#fb7185', item: '#facc15', neutral: '#4ade80' };
  for (const contact of getRadarContacts(world, options)) {
    const plotted = toScreen(contact.position);
    ctx.beginPath();
    ctx.arc(plotted.x, plotted.y, contact.category === 'player' ? 5 : 4, 0, Math.PI * 2);
    ctx.fillStyle = colors[contact.category];
    ctx.fill();
    ctx.strokeStyle = 'rgba(11, 15, 20, 0.9)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  ctx.restore();

  ctx.fillStyle = '#4ade80';
  ctx.beginPath();
  ctx.moveTo(center, center - 9);
  ctx.lineTo(center + 7, center + 6);
  ctx.lineTo(center, center + 3);
  ctx.lineTo(center - 7, center + 6);
  ctx.closePath();
  ctx.fill();
}

UMB.views.world = async (el) => {
  const bots = await UMB.api('/bots');
  if (!bots.length) {
    UMB.onRadarTick = null;
    el.innerHTML = `<div class="card empty">Create a bot to inspect live world awareness, 2D radar, and 3D screen.</div>`;
    return;
  }
  const selectedId = UMB._worldBotId && bots.some((bot) => bot.id === UMB._worldBotId) ? UMB._worldBotId : bots[0].id;
  UMB._worldBotId = selectedId;
  const selectedBot = bots.find((bot) => bot.id === selectedId);
  const options = { range: 32, players: true, entities: true };
  let [world, viewer] = await Promise.all([
    UMB.api(`/bots/${selectedId}/world`),
    UMB.api(`/bots/${selectedId}/viewer`),
  ]);
  let refreshing = false;
  let pathSettingsOpen = false;
  let pathSettingsDirty = false;
  let pathSettingsDraft = {
    allowDig: false,
    allowScaffolding: false,
    avoidHostileMobs: true,
    maxDropDown: 3,
    ...(world.pathfinding?.settings || {}),
  };

  const render = () => {
    const path = world.pathfinding;
    const pathStatus = selectedBot.edition === 'bedrock'
      ? 'Basic steering · block pathfinding unavailable'
      : path
        ? `${path.status} · ${path.pathLength} nodes · ${path.visitedNodes} visited`
        : 'Waiting for path data';
    el.innerHTML = `
      <div class="card world-toolbar" style="margin-bottom:14px">
        <div class="toolbar">
          <label class="muted" for="worldBotSel">Select Bot:</label>
          <select class="select" id="worldBotSel">${bots.map((bot) => `<option value="${bot.id}" ${bot.id === selectedId ? 'selected' : ''}>${UMB.esc(bot.username)} (${bot.edition} · ${bot.state})</option>`).join('')}</select>
          <button class="btn btn-sm" id="worldRefresh">Refresh</button>
          <span class="muted" id="radarLiveStatus" role="status" aria-live="polite">Live updates every 5 seconds</span>
        </div>
      </div>
      ${world.note ? `<div class="notice">${UMB.esc(world.note)}</div>` : ''}
      <div class="grid grid-stats world-stats" style="margin-bottom:14px">
        <div class="stat-card"><div class="stat-label">Position</div><div class="stat-value mono" style="font-size:18px">${world.position ? `${world.position.x}, ${world.position.y}, ${world.position.z}` : '—'}</div></div>
        <div class="stat-card"><div class="stat-label">Dimension</div><div class="stat-value" style="font-size:18px">${UMB.esc(world.dimension || '—')}</div></div>
        <div class="stat-card"><div class="stat-label">Biome</div><div class="stat-value" style="font-size:18px">${UMB.esc(world.biome || 'N/A')}</div></div>
        <div class="stat-card"><div class="stat-label">Block Below</div><div class="stat-value mono" style="font-size:16px">${UMB.esc(world.blockBelow || 'N/A')}</div></div>
      </div>
      <div class="card radar-card" style="margin-bottom:14px">
        <div class="card-head">
          <div><h3 class="card-title">Live Tactical Radar</h3><span class="muted">Bot heading is always at the top</span></div>
          <span class="badge badge-${world.position ? 'online' : 'offline'}">${world.position ? 'TRACKING' : 'BOT OFFLINE'}</span>
        </div>
        <div class="radar-controls">
          <label>Range <select class="select" id="radarRange"><option value="16">16 blocks</option><option value="32">32 blocks</option><option value="64">64 blocks</option></select></label>
          <label><input type="checkbox" id="radarPlayers" checked /> Players</label>
          <label><input type="checkbox" id="radarEntities" checked /> Entities</label>
        </div>
        <div class="radar-stage">
          <canvas id="worldRadar" aria-label="Top-down radar showing nearby players, entities, and the current route"></canvas>
          <div class="radar-sweep" aria-hidden="true"></div>
          <span class="radar-forward" aria-hidden="true">FRONT</span>
        </div>
        <div class="radar-legend">
          <span><i class="radar-key player"></i>Player</span><span><i class="radar-key hostile"></i>Hostile</span>
          <span><i class="radar-key neutral"></i>Other</span><span><i class="radar-key route"></i>Path</span>
        </div>
        <div class="radar-path-status"><strong>Navigation:</strong> ${UMB.esc(pathStatus)}${path?.cost !== null && path?.cost !== undefined ? ` · cost ${UMB.esc(path.cost)} · ${UMB.esc(path.timeMs ?? '—')} ms` : ''}</div>
        ${selectedBot.edition === 'java' ? `
          <details class="pathfinding-settings" ${pathSettingsOpen ? 'open' : ''}>
            <summary>Java pathfinding safety settings</summary>
            <p class="muted">Changes apply to this bot immediately. Digging and scaffolding can alter the authorized server world; both are off by default.</p>
            <form id="pathfindingSettingsForm">
              <label><input type="checkbox" name="avoidHostileMobs" ${pathSettingsDraft.avoidHostileMobs ? 'checked' : ''}> Avoid hostile mobs when possible</label>
              <label><input type="checkbox" name="allowDig" ${pathSettingsDraft.allowDig ? 'checked' : ''}> Allow breaking blocks to make a route</label>
              <label><input type="checkbox" name="allowScaffolding" ${pathSettingsDraft.allowScaffolding ? 'checked' : ''}> Allow placing dirt/cobblestone scaffolding</label>
              <label>Maximum safe drop
                <select class="select" name="maxDropDown">
                  ${[1, 2, 3, 4].map((blocks) => `<option value="${blocks}" ${Number(pathSettingsDraft.maxDropDown) === blocks ? 'selected' : ''}>${blocks} block${blocks === 1 ? '' : 's'}</option>`).join('')}
                </select>
              </label>
              <button class="btn btn-sm btn-primary" type="submit">Save pathfinding settings</button>
            </form>
          </details>
        ` : '<div class="radar-path-status muted">Bedrock uses direct steering; Java A* pathfinding settings are unavailable.</div>'}
      </div>
      <div class="card" style="margin-bottom:14px">
        <div class="card-head">
          <h3 class="card-title">Live 3D Bot Screen (${UMB.esc(selectedBot.edition.toUpperCase())})</h3>
          <div class="toolbar">
            ${viewer.supported
              ? (viewer.running && viewer.port
                  ? `<button class="btn btn-sm btn-danger" id="stop3dBtn">Stop 3D</button>
                     <a class="btn btn-sm" href="${UMB.esc(`${window.location.protocol}//${window.location.hostname}:${viewer.port}/`)}" target="_blank" rel="noopener">Open Tab ↗</a>`
                  : `<button class="btn btn-sm btn-primary" id="start3dBtn" ${selectedBot.state !== 'online' ? 'disabled' : ''}>Start 3D Screen</button>`)
              : UMB.badge('Java Only', 'bedrock')}
          </div>
        </div>
        ${
          !viewer.supported
            ? `<div class="empty" style="padding:28px 16px">${UMB.esc(viewer.note || '3D block screen is Java-only.')}</div>`
            : viewer.running && viewer.port
              ? `<iframe title="Bot 3D View" src="${UMB.esc(`${window.location.protocol}//${window.location.hostname}:${viewer.port}/`)}" style="width:100%;height:320px;border:1px solid var(--border);border-radius:10px;background:#000"></iframe>`
              : `<div class="empty" style="padding:36px 16px">${selectedBot.state === 'online' ? 'Click <strong>Start 3D Screen</strong> to stream live first-person WebGL blocks &amp; entities.' : 'Start the Java bot first, then click <strong>Start 3D Screen</strong>.'}</div>`
        }
      </div>
      <div class="grid grid-2">
        <div class="card"><div class="card-head"><h3 class="card-title">Nearby Players (${world.players?.length || 0})</h3></div>
          <div class="table-wrap"><table><thead><tr><th>Username</th><th>Distance</th><th>Coords</th></tr></thead><tbody>
            ${(world.players || []).map((player) => `<tr><td>${UMB.esc(player.username)}</td><td>${player.distance ?? '—'}m</td><td class="mono">${player.position ? `${player.position.x}, ${player.position.y}, ${player.position.z}` : '—'}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">None visible.</td></tr>'}
          </tbody></table></div>
        </div>
        <div class="card"><div class="card-head"><h3 class="card-title">Nearby Entities (${world.entities?.length || 0})</h3></div>
          <div class="table-wrap"><table><thead><tr><th>Name</th><th>Type</th><th>Distance</th></tr></thead><tbody>
            ${(world.entities || []).map((entity) => `<tr><td>${UMB.esc(entity.name)}</td><td>${UMB.esc(entity.type)}</td><td>${entity.distance ?? '—'}m</td></tr>`).join('') || '<tr><td colspan="3" class="empty">None nearby.</td></tr>'}
          </tbody></table></div>
        </div>
      </div>
    `;

    const range = el.querySelector('#radarRange');
    const players = el.querySelector('#radarPlayers');
    const entities = el.querySelector('#radarEntities');
    const redraw = () => drawWorldRadar(el.querySelector('#worldRadar'), world, options);
    range.value = String(options.range);
    players.checked = options.players;
    entities.checked = options.entities;
    range.onchange = () => { options.range = Number(range.value); redraw(); };
    players.onchange = () => { options.players = players.checked; redraw(); };
    entities.onchange = () => { options.entities = entities.checked; redraw(); };
    const pathSettings = el.querySelector('.pathfinding-settings');
    if (pathSettings) {
      pathSettings.ontoggle = () => { pathSettingsOpen = pathSettings.open; };
      const form = pathSettings.querySelector('#pathfindingSettingsForm');
      form.onchange = (event) => {
        const input = event.target;
        if (input.name === 'maxDropDown') pathSettingsDraft.maxDropDown = Number(input.value);
        else pathSettingsDraft[input.name] = input.checked;
        pathSettingsDirty = true;
      };
      form.onsubmit = async (event) => {
        event.preventDefault();
        const button = form.querySelector('button[type="submit"]');
        button.disabled = true;
        try {
          await UMB.api(`/bots/${selectedId}`, {
            method: 'PATCH',
            body: { settings: { pathfinding: pathSettingsDraft } },
          });
          pathSettingsDirty = false;
          UMB.toast('Java pathfinding settings saved and applied');
          await refreshWorld();
        } catch (err) {
          UMB.toast(err.message, 'error');
        } finally {
          button.disabled = false;
        }
      };
    }
    el.querySelector('#worldBotSel').onchange = (event) => {
      UMB._worldBotId = event.target.value;
      UMB.navigate('world');
    };
    el.querySelector('#worldRefresh').onclick = refreshWorld;
    el.querySelector('#start3dBtn')?.addEventListener('click', async () => {
      try {
        viewer = await UMB.api(`/bots/${selectedId}/viewer/start`, { method: 'POST', body: { firstPerson: true, viewDistance: 4 } });
        UMB.toast('3D Bot Screen started');
        render();
      } catch (err) { UMB.toast(err.message, 'error'); }
    });
    el.querySelector('#stop3dBtn')?.addEventListener('click', async () => {
      viewer = await UMB.api(`/bots/${selectedId}/viewer/stop`, { method: 'POST' });
      UMB.toast('3D Bot Screen stopped');
      render();
    });
    redraw();
  };

  async function refreshWorld() {
    if (refreshing || !el.querySelector('#worldRadar')) return;
    refreshing = true;
    const status = el.querySelector('#radarLiveStatus');
    if (status) status.textContent = 'Refreshing…';
    try {
      const [nextWorld, nextViewer] = await Promise.all([
        UMB.api(`/bots/${selectedId}/world`),
        UMB.api(`/bots/${selectedId}/viewer`),
      ]);
      if (!el.querySelector('#worldRadar')) return;
      world = nextWorld;
      viewer = nextViewer;
      if (!pathSettingsDirty && selectedBot.edition === 'java') {
        pathSettingsDraft = {
          allowDig: false,
          allowScaffolding: false,
          avoidHostileMobs: true,
          maxDropDown: 3,
          ...(world.pathfinding?.settings || {}),
        };
      }
      render();
      const liveStatus = el.querySelector('#radarLiveStatus');
      if (liveStatus) liveStatus.textContent = `Live · updated ${new Date().toLocaleTimeString()}`;
    } catch (err) {
      const liveStatus = el.querySelector('#radarLiveStatus');
      if (liveStatus) {
        liveStatus.textContent = 'Update failed';
        liveStatus.title = err.message;
      }
    } finally {
      refreshing = false;
    }
  }

  render();
  UMB.onRadarTick = (pkt) => {
    const radarCanvas = el.querySelector('#worldRadar');
    if (!radarCanvas || !document.body.contains(radarCanvas) || pkt.botId !== selectedId) return;
    world = pkt.world;
    drawWorldRadar(radarCanvas, world, options);
    const statVals = el.querySelectorAll('.world-stats .stat-value');
    if (statVals[0]) statVals[0].textContent = world.position ? `${world.position.x}, ${world.position.y}, ${world.position.z}` : '—';
    if (statVals[1]) statVals[1].textContent = world.dimension || '—';
    if (statVals[2]) statVals[2].textContent = world.biome || 'N/A';
    if (statVals[3]) statVals[3].textContent = world.blockBelow || 'N/A';
    const liveStatus = el.querySelector('#radarLiveStatus');
    if (liveStatus) liveStatus.textContent = 'Live · Socket.IO zero-delay';
  };
  const refreshTimer = window.setInterval(refreshWorld, 5000);
  UMB._viewCleanup = () => {
    window.clearInterval(refreshTimer);
    UMB.onRadarTick = null;
  };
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
