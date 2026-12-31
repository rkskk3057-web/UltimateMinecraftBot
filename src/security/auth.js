'use strict';

const crypto = require('node:crypto');
const bcrypt = require('bcryptjs');
const { createId, nowIso, safeJsonParse } = require('../utils/helpers');
const { UnauthorizedError, ValidationError, ConflictError } = require('../utils/errors');

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function timingSafeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

class AuthService {
  constructor({ db, config, logger }) {
    this.db = db;
    this.config = config;
    this.logger = logger;
  }

  async init() {
    if (this.config.auth.enabled) {
      const userCount = this.db.get('SELECT COUNT(*) AS cnt FROM users').cnt;
      if (userCount === 0 && this.config.auth.adminPassword) {
        await this.createUser({
          username: this.config.auth.adminUsername || 'admin',
          password: this.config.auth.adminPassword,
          role: 'admin',
        });
        this.logger.info(`Created initial admin user "${this.config.auth.adminUsername || 'admin'}"`, {
          category: 'security',
        });
      } else if (userCount === 0) {
        this.logger.warn(
          'DASHBOARD_AUTH_ENABLED=true but no users exist. Set ADMIN_PASSWORD in .env or run `npm run setup`.',
          { category: 'security' }
        );
      }
    }
    this.cleanExpiredSessions();
  }

  isAuthEnabled() {
    return Boolean(this.config.auth.enabled);
  }

  async createUser({ username, password, role = 'admin' }) {
    const clean = String(username || '').trim();
    if (!clean || clean.length < 3 || clean.length > 32) {
      throw new ValidationError('Username must be 3-32 characters');
    }
    if (!password || String(password).length < 8) {
      throw new ValidationError('Password must be at least 8 characters');
    }
    const existing = this.db.get('SELECT id FROM users WHERE username = ?', [clean]);
    if (existing) throw new ConflictError(`User "${clean}" already exists`);

    const passwordHash = await bcrypt.hash(String(password), 10);
    const id = createId('usr');
    this.db.run(
      `INSERT INTO users (id, username, password_hash, role, created_at) VALUES (?, ?, ?, ?, ?)`,
      [id, clean, passwordHash, role, nowIso()]
    );
    return { id, username: clean, role };
  }

  async verifyLogin(username, password) {
    const user = this.db.get('SELECT * FROM users WHERE username = ?', [String(username || '').trim()]);
    if (!user) throw new UnauthorizedError('Invalid username or password');
    const ok = await bcrypt.compare(String(password || ''), user.password_hash);
    if (!ok) throw new UnauthorizedError('Invalid username or password');

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = sha256(rawToken);
    const created = nowIso();
    const expiresAt = new Date(Date.now() + (this.config.auth.sessionTtlMs || 86400000)).toISOString();

    this.db.run(
      'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      [tokenHash, user.id, created, expiresAt]
    );
    this.db.run('UPDATE users SET last_login_at = ? WHERE id = ?', [created, user.id]);

    return {
      token: rawToken,
      expiresAt,
      user: { id: user.id, username: user.username, role: user.role },
    };
  }

  logout(rawToken) {
    if (!rawToken) return;
    this.db.run('DELETE FROM sessions WHERE token_hash = ?', [sha256(rawToken)]);
  }

  cleanExpiredSessions() {
    this.db.run('DELETE FROM sessions WHERE expires_at < ?', [nowIso()]);
  }

  verifySession(rawToken) {
    if (!rawToken) return null;
    const tokenHash = sha256(rawToken);
    const row = this.db.get(
      `SELECT s.token_hash, s.expires_at, u.id, u.username, u.role
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`,
      [tokenHash]
    );
    if (!row) return null;
    if (new Date(row.expires_at).getTime() < Date.now()) {
      this.db.run('DELETE FROM sessions WHERE token_hash = ?', [tokenHash]);
      return null;
    }
    return { id: row.id, username: row.username, role: row.role, via: 'session' };
  }

  createApiKey(name, scopes = ['read', 'write']) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new ValidationError('API key name is required');
    const id = createId('key');
    const rawKey = `umb_${crypto.randomBytes(24).toString('hex')}`;
    const keyHash = sha256(rawKey);
    const prefix = rawKey.slice(0, 10);
    this.db.run(
      `INSERT INTO api_keys (id, name, key_hash, key_prefix, scopes_json, created_at, enabled)
       VALUES (?, ?, ?, ?, ?, ?, 1)`,
      [id, cleanName, keyHash, prefix, JSON.stringify(scopes), nowIso()]
    );
    return { id, name: cleanName, prefix, scopes, key: rawKey };
  }

  listApiKeys() {
    return this.db
      .all('SELECT id, name, key_prefix, scopes_json, created_at, last_used_at, enabled FROM api_keys ORDER BY created_at DESC')
      .map((r) => ({
        id: r.id,
        name: r.name,
        prefix: r.key_prefix,
        scopes: safeJsonParse(r.scopes_json, []),
        createdAt: r.created_at,
        lastUsedAt: r.last_used_at,
        enabled: Boolean(r.enabled),
      }));
  }

  deleteApiKey(id) {
    const res = this.db.run('DELETE FROM api_keys WHERE id = ?', [id]);
    return res.changes > 0;
  }

  toggleApiKey(id, enabled) {
    const res = this.db.run('UPDATE api_keys SET enabled = ? WHERE id = ?', [enabled ? 1 : 0, id]);
    return res.changes > 0;
  }

  verifyApiKey(rawKey) {
    if (!rawKey || !String(rawKey).startsWith('umb_')) return null;
    const hash = sha256(rawKey);
    const row = this.db.get('SELECT * FROM api_keys WHERE key_hash = ? AND enabled = 1', [hash]);
    if (!row || !timingSafeHexEqual(row.key_hash, hash)) return null;
    this.db.run('UPDATE api_keys SET last_used_at = ? WHERE id = ?', [nowIso(), row.id]);
    return {
      id: row.id,
      username: `api:${row.name}`,
      role: 'api',
      scopes: safeJsonParse(row.scopes_json, ['read', 'write']),
      via: 'api_key',
    };
  }

  extractToken(req) {
    const authHeader = req.headers?.authorization || '';
    if (authHeader.startsWith('Bearer ')) return authHeader.slice(7).trim();
    const apiKeyHeader = req.headers?.['x-api-key'];
    if (apiKeyHeader) return String(apiKeyHeader).trim();
    const cookie = req.headers?.cookie || '';
    const match = cookie.match(/(?:^|;\s*)umb_session=([^;]+)/);
    return match ? decodeURIComponent(match[1]) : null;
  }

  middleware() {
    return (req, res, next) => {
      const token = this.extractToken(req);
      const principal = this.verifyApiKey(token) || this.verifySession(token);
      if (principal) {
        req.user = principal;
        return next();
      }
      if (!this.isAuthEnabled()) {
        req.user = { id: 'local', username: 'local-admin', role: 'admin', via: 'localhost' };
        return next();
      }
      return next(new UnauthorizedError('Valid session token or API key required'));
    };
  }

  socketAuthMiddleware() {
    return (socket, next) => {
      if (!this.isAuthEnabled()) {
        socket.user = { id: 'local', username: 'local-admin', role: 'admin' };
        return next();
      }
      const token =
        socket.handshake.auth?.token ||
        socket.handshake.headers?.['x-api-key'] ||
        (socket.handshake.headers?.authorization || '').replace(/^Bearer\s+/i, '');
      const principal = this.verifyApiKey(token) || this.verifySession(token);
      if (!principal) return next(new Error('Unauthorized'));
      socket.user = principal;
      return next();
    };
  }
}

module.exports = { AuthService, sha256 };
