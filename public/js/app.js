'use strict';

(() => {
  const TITLES = {
    overview: 'Overview',
    bots: 'Bot Manager',
    java: 'Java Engine',
    bedrock: 'Bedrock Engine',
    servers: 'Server Manager',
    profiles: 'Behaviour Profiles',
    movement: 'Movement Controls',
    survival: 'Survival Automation',
    chat: 'Chat Automation',
    events: 'Event Automation',
    world: 'World Awareness',
    tasks: 'Task Manager',
    plugins: 'Plugin Manager',
    scripts: 'Script Editor',
    logs: 'Activity Logs',
    performance: 'Performance Monitor',
    database: 'Database & Backup',
    api: 'API Settings',
    settings: 'General Settings',
  };

  let currentView = 'overview';

  UMB.navigate = async (view) => {
    if (!UMB.views[view]) view = 'overview';
    currentView = view;
    document.getElementById('pageTitle').textContent = TITLES[view] || view;
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === view);
    });
    document.getElementById('sidebar').classList.remove('open');

    const el = document.getElementById('viewContainer');
    el.innerHTML = '<div class="loading-state">Loading…</div>';
    try {
      await UMB.views[view](el);
    } catch (err) {
      if (err.status === 401) {
        UMB.showLoginModal();
        return;
      }
      el.innerHTML = `<div class="notice notice-warn">Failed to load view: ${UMB.esc(err.message)}</div>`;
    }
  };

  UMB.refresh = () => UMB.navigate(currentView);

  UMB.showLoginModal = () => {
    UMB.modal.open(
      'Dashboard Login',
      `<form id="loginForm" class="form-grid">
        <div class="field field-full"><label>Username</label><input class="input" name="username" required value="admin" /></div>
        <div class="field field-full"><label>Password</label><input class="input" name="password" type="password" required /></div>
        <div class="field field-full toolbar" style="justify-content:flex-end"><button class="btn btn-primary" type="submit">Sign In</button></div>
      </form>`,
      (body) => {
        body.querySelector('#loginForm').onsubmit = async (e) => {
          e.preventDefault();
          const f = new FormData(e.target);
          try {
            const res = await UMB.api('/auth/login', {
              method: 'POST',
              body: { username: f.get('username'), password: f.get('password') },
            });
            localStorage.setItem('umb_token', res.token);
            UMB.modal.close();
            initSocket();
            UMB.refresh();
          } catch (err) {
            UMB.toast(err.message, 'error');
          }
        };
      }
    );
  };

  function initSocket() {
    const statusEl = document.getElementById('socketStatus');
    const token = localStorage.getItem('umb_token');
    const socket = io({ auth: token ? { token } : undefined });

    socket.on('connect', () => {
      statusEl.innerHTML = '<span class="dot dot-ok"></span> Live connected';
    });
    socket.on('disconnect', () => {
      statusEl.innerHTML = '<span class="dot dot-off"></span> Reconnecting…';
    });
    socket.on('connect_error', () => {
      statusEl.innerHTML = '<span class="dot dot-err"></span> Disconnected';
    });

    socket.on('bot:status', () => {
      if (['overview', 'bots'].includes(currentView)) UMB.refresh();
    });
    socket.on('bot:created', () => {
      if (['overview', 'bots'].includes(currentView)) UMB.refresh();
    });
    socket.on('bot:deleted', () => {
      if (['overview', 'bots'].includes(currentView)) UMB.refresh();
    });
    socket.on('task:update', () => {
      if (currentView === 'tasks') UMB.refresh();
    });
    socket.on('log', (entry) => {
      const box = document.getElementById('liveLogBox');
      if (box) {
        const div = document.createElement('div');
        div.className = 'log-line';
        div.innerHTML = `<span class="log-time">${UMB.fmtTime(entry.timestamp)}</span><span class="badge badge-${entry.level === 'error' ? 'error' : entry.level === 'warn' ? 'warn' : 'offline'}">${UMB.esc(entry.category)}</span><span class="log-${entry.level}">${UMB.esc(entry.message)}</span>`;
        box.prepend(div);
      }
    });
    socket.on('metrics', () => {
      if (currentView === 'performance') UMB.refresh();
    });
  }

  // Wire UI chrome
  document.getElementById('navMenu').addEventListener('click', (e) => {
    const btn = e.target.closest('.nav-item');
    if (btn && btn.dataset.view) UMB.navigate(btn.dataset.view);
  });
  document.getElementById('sidebarOpen').onclick = () => document.getElementById('sidebar').classList.add('open');
  document.getElementById('sidebarClose').onclick = () => document.getElementById('sidebar').classList.remove('open');
  document.getElementById('modalClose').onclick = () => UMB.modal.close();
  document.getElementById('modalBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'modalBackdrop') UMB.modal.close();
  });
  document.getElementById('quickCreateBotBtn').onclick = () => UMB.openCreateBotModal();

  // Command console drawer
  const consoleDrawer = document.getElementById('consoleDrawer');
  const consoleOutput = document.getElementById('consoleOutput');
  const appendConsole = (text) => {
    consoleOutput.textContent += `${text}\n`;
    consoleOutput.scrollTop = consoleOutput.scrollHeight;
  };
  document.getElementById('toggleConsoleBtn').onclick = () => {
    consoleDrawer.classList.toggle('hidden');
    if (!consoleDrawer.classList.contains('hidden')) document.getElementById('consoleInput').focus();
  };
  document.getElementById('closeConsoleBtn').onclick = () => consoleDrawer.classList.add('hidden');
  document.getElementById('consoleForm').onsubmit = async (e) => {
    e.preventDefault();
    const input = document.getElementById('consoleInput');
    const cmd = input.value.trim();
    if (!cmd) return;
    input.value = '';
    appendConsole(`> ${cmd}`);
    try {
      const res = await UMB.api('/commands', { method: 'POST', body: { command: cmd } });
      appendConsole(JSON.stringify(res.result, null, 2));
      if (['bots', 'overview'].includes(currentView)) UMB.refresh();
    } catch (err) {
      appendConsole(`ERROR: ${err.message}`);
    }
  };

  // Boot
  initSocket();
  UMB.navigate('overview');
})();
