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
    if (typeof UMB._viewCleanup === 'function') {
      UMB._viewCleanup();
      UMB._viewCleanup = null;
    }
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
    if (typeof window.io !== 'function') {
      setConnectionStatus(statusEl, 'dot-err', 'Live updates unavailable');
      return;
    }
    const token = localStorage.getItem('umb_token');
    const socket = io({ auth: token ? { token } : undefined });

    socket.on('connect', () => {
      setConnectionStatus(statusEl, 'dot-ok', 'Live connected');
    });
    socket.on('disconnect', () => {
      setConnectionStatus(statusEl, 'dot-warn', 'Reconnecting…');
    });
    socket.on('connect_error', () => {
      setConnectionStatus(statusEl, 'dot-err', 'Live updates unavailable');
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
    socket.on('bot:radar', (data) => {
      if (typeof UMB.onRadarTick === 'function') UMB.onRadarTick(data);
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

  function setConnectionStatus(element, dotClass, message, title = message) {
    if (!element) return;
    const dot = document.createElement('span');
    dot.className = `dot ${dotClass}`;
    dot.setAttribute('aria-hidden', 'true');
    element.replaceChildren(dot, document.createTextNode(message));
    element.title = title;
  }

  function formatUptime(seconds) {
    const total = Math.max(0, Number(seconds) || 0);
    const days = Math.floor(total / 86400);
    const hours = Math.floor((total % 86400) / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    if (days) return `${days}d ${hours}h`;
    if (hours) return `${hours}h ${minutes}m`;
    return `${minutes}m`;
  }

  async function refreshServerHealth() {
    const statusEl = document.getElementById('serverHealthStatus');
    if (!statusEl) return;
    try {
      const response = await fetch('/api/health', { cache: 'no-store' });
      if (!response.ok) throw new Error(`Health check returned HTTP ${response.status}`);
      const health = await response.json();
      if (health.status === 'ok' && health.database) {
        setConnectionStatus(statusEl, 'dot-ok', 'Server online', `Server online · uptime ${formatUptime(health.uptimeSec)}`);
      } else {
        setConnectionStatus(statusEl, 'dot-warn', 'Server degraded', 'The server or database reported a problem');
      }
    } catch (err) {
      setConnectionStatus(statusEl, 'dot-err', 'Server unreachable', `Health check failed: ${err.message}`);
    }
  }

  function initServerHealth() {
    refreshServerHealth();
    window.setInterval(refreshServerHealth, 30000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') refreshServerHealth();
    });
  }

  function initPwa() {
    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/service-worker.js').catch((err) => {
          console.error('Dashboard offline support could not be enabled:', err);
        });
      });
    }

    const installButton = document.getElementById('installAppBtn');
    if (!installButton) return;
    let installPrompt = null;

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      installPrompt = event;
      installButton.classList.remove('hidden');
    });

    installButton.addEventListener('click', async () => {
      if (!installPrompt) {
        UMB.toast('Use your browser menu to add this dashboard to the home screen.');
        return;
      }
      const prompt = installPrompt;
      installPrompt = null;
      installButton.classList.add('hidden');
      try {
        await prompt.prompt();
        const choice = await prompt.userChoice;
        if (choice.outcome === 'accepted') UMB.toast('Dashboard added to your apps');
      } catch (err) {
        UMB.toast(`Could not install dashboard: ${err.message}`, 'error');
      }
    });

    window.addEventListener('appinstalled', () => {
      installPrompt = null;
      installButton.classList.add('hidden');
      UMB.toast('Dashboard installed');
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
  initPwa();
  initServerHealth();
  initSocket();
  UMB.navigate('overview');
})();
