'use strict';

const { createId, nowIso } = require('../utils/helpers');
const { NotFoundError } = require('../utils/errors');

class ServerManager {
  constructor({ db, logger }) {
    this.db = db;
    this.logger = logger;
  }

  format(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      edition: row.edition,
      host: row.host,
      port: row.port,
      version: row.version,
      authMode: row.auth_mode,
      software: row.software,
      description: row.description,
      authorized: Boolean(row.authorized),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  listServers({ edition } = {}) {
    if (edition) {
      return this.db.all('SELECT * FROM servers WHERE edition = ? ORDER BY created_at DESC', [edition]).map((r) => this.format(r));
    }
    return this.db.all('SELECT * FROM servers ORDER BY created_at DESC').map((r) => this.format(r));
  }

  getServer(id) {
    return this.format(this.db.get('SELECT * FROM servers WHERE id = ?', [id]));
  }

  createServer(data) {
    const id = createId('srv');
    const now = nowIso();
    this.db.run(
      `INSERT INTO servers (id, name, edition, host, port, version, auth_mode, software, description, authorized, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        data.name,
        data.edition,
        data.host,
        data.port,
        data.version || 'auto',
        data.authMode || 'offline',
        data.software || (data.edition === 'bedrock' ? 'bedrock-dedicated' : 'vanilla'),
        data.description || '',
        data.authorized === false ? 0 : 1,
        now,
        now,
      ]
    );
    this.logger.info(`Added ${data.edition} server "${data.name}" (${data.host}:${data.port})`, { category: 'servers' });
    return this.getServer(id);
  }

  updateServer(id, patch) {
    const existing = this.getServer(id);
    if (!existing) throw new NotFoundError(`Server "${id}" not found`);
    const next = {
      name: patch.name ?? existing.name,
      edition: patch.edition ?? existing.edition,
      host: patch.host ?? existing.host,
      port: patch.port ?? existing.port,
      version: patch.version ?? existing.version,
      authMode: patch.authMode ?? existing.authMode,
      software: patch.software ?? existing.software,
      description: patch.description ?? existing.description,
      authorized: patch.authorized ?? existing.authorized,
    };
    this.db.run(
      `UPDATE servers SET name=?, edition=?, host=?, port=?, version=?, auth_mode=?, software=?, description=?, authorized=?, updated_at=? WHERE id=?`,
      [
        next.name,
        next.edition,
        next.host,
        next.port,
        next.version,
        next.authMode,
        next.software,
        next.description,
        next.authorized ? 1 : 0,
        nowIso(),
        id,
      ]
    );
    return this.getServer(id);
  }

  deleteServer(id) {
    const res = this.db.run('DELETE FROM servers WHERE id = ?', [id]);
    if (res.changes === 0) throw new NotFoundError(`Server "${id}" not found`);
    return { deleted: true, id };
  }
}

module.exports = { ServerManager };
