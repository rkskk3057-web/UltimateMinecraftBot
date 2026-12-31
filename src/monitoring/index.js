'use strict';

const os = require('node:os');
const { nowIso } = require('../utils/helpers');

class PerformanceMonitor {
  constructor({ db, botManager, taskQueue, logger, sampleIntervalMs = 5000 }) {
    this.db = db;
    this.botManager = botManager;
    this.taskQueue = taskQueue;
    this.logger = logger;
    this.sampleIntervalMs = sampleIntervalMs;
    this.timer = null;
    this.prevCpu = this.readCpuTotals();
    this.history = [];
    this.maxHistory = 120;
    this.startedAt = Date.now();
    this.onSample = null;
  }

  readCpuTotals() {
    const cpus = os.cpus();
    let idle = 0;
    let total = 0;
    for (const c of cpus) {
      idle += c.times.idle;
      total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
    }
    return { idle, total };
  }

  computeCpuPercent() {
    const curr = this.readCpuTotals();
    const idleDiff = curr.idle - this.prevCpu.idle;
    const totalDiff = curr.total - this.prevCpu.total;
    this.prevCpu = curr;
    if (totalDiff <= 0) return 0;
    return Number((((totalDiff - idleDiff) / totalDiff) * 100).toFixed(1));
  }

  sample(persist = false) {
    const memTotal = os.totalmem() / (1024 * 1024);
    const memFree = os.freemem() / (1024 * 1024);
    const memUsed = memTotal - memFree;
    const procMem = process.memoryUsage();
    const bots = this.botManager ? this.botManager.listBots() : [];
    const onlineBots = bots.filter((b) => b.state === 'online');
    const latencies = onlineBots.map((b) => b.latencyMs).filter((l) => typeof l === 'number' && l >= 0);
    const avgLatency = latencies.length
      ? Number((latencies.reduce((a, b) => a + b, 0) / latencies.length).toFixed(1))
      : null;

    const activeTasks = this.taskQueue ? this.taskQueue.getStats().active : 0;
    const failedTasks = this.taskQueue ? this.taskQueue.getStats().failed : 0;

    const point = {
      timestamp: nowIso(),
      cpuPercent: this.computeCpuPercent(),
      ramUsedMb: Number(memUsed.toFixed(1)),
      ramTotalMb: Number(memTotal.toFixed(1)),
      ramPercent: Number(((memUsed / memTotal) * 100).toFixed(1)),
      processRssMb: Number((procMem.rss / (1024 * 1024)).toFixed(1)),
      heapUsedMb: Number((procMem.heapUsed / (1024 * 1024)).toFixed(1)),
      uptimeSec: Math.floor((Date.now() - this.startedAt) / 1000),
      botsTotal: bots.length,
      botsOnline: onlineBots.length,
      botsOffline: bots.length - onlineBots.length,
      javaBots: bots.filter((b) => b.edition === 'java').length,
      bedrockBots: bots.filter((b) => b.edition === 'bedrock').length,
      activeTasks,
      failedTasks,
      avgLatencyMs: avgLatency,
    };

    this.history.push(point);
    if (this.history.length > this.maxHistory) this.history.shift();

    if (persist && this.db) {
      try {
        this.db.run(
          `INSERT INTO metrics_history
           (cpu_percent, ram_used_mb, ram_total_mb, process_rss_mb, bots_total, bots_online, active_tasks, avg_latency_ms, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            point.cpuPercent,
            point.ramUsedMb,
            point.ramTotalMb,
            point.processRssMb,
            point.botsTotal,
            point.botsOnline,
            point.activeTasks,
            point.avgLatencyMs,
            point.timestamp,
          ]
        );
        // Keep last 500 persisted samples
        this.db.run(
          'DELETE FROM metrics_history WHERE id NOT IN (SELECT id FROM metrics_history ORDER BY id DESC LIMIT 500)'
        );
      } catch {
        // non-fatal
      }
    }

    if (typeof this.onSample === 'function') {
      this.onSample(point);
    }
    return point;
  }

  start() {
    if (this.timer) return;
    let tick = 0;
    this.timer = setInterval(() => {
      tick += 1;
      this.sample(tick % 6 === 0);
    }, this.sampleIntervalMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  getLatest() {
    return this.history[this.history.length - 1] || this.sample(false);
  }

  getHistory(limit = 60) {
    return this.history.slice(-limit);
  }

  getDiagnostics() {
    const dbHealth = this.db ? this.db.getHealth() : { healthy: false };
    return {
      nodeVersion: process.version,
      platform: `${os.platform()} ${os.release()} (${os.arch()})`,
      cpus: os.cpus().length,
      hostname: os.hostname(),
      pid: process.pid,
      uptimeSec: Math.floor((Date.now() - this.startedAt) / 1000),
      memory: {
        processRssMb: Number((process.memoryUsage().rss / (1024 * 1024)).toFixed(1)),
        heapUsedMb: Number((process.memoryUsage().heapUsed / (1024 * 1024)).toFixed(1)),
        systemFreeMb: Number((os.freemem() / (1024 * 1024)).toFixed(1)),
        systemTotalMb: Number((os.totalmem() / (1024 * 1024)).toFixed(1)),
      },
      database: dbHealth,
      metrics: this.getLatest(),
    };
  }
}

module.exports = { PerformanceMonitor };
