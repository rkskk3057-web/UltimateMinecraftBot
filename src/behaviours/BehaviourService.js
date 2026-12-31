'use strict';

const { createId, nowIso } = require('../utils/helpers');
const { NotFoundError, ConflictError, ValidationError } = require('../utils/errors');

class BehaviourService {
  constructor({ db, logger }) {
    this.db = db;
    this.logger = logger;
  }

  format(row) {
    if (!row) return null;
    let settings = {};
    try {
      settings = JSON.parse(row.settings_json || '{}');
    } catch {
      settings = {};
    }
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      category: row.category,
      description: row.description,
      isBuiltin: Boolean(row.is_builtin),
      settings,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  listProfiles() {
    return this.db
      .all('SELECT * FROM behaviour_profiles ORDER BY is_builtin DESC, name ASC')
      .map((r) => this.format(r));
  }

  getProfile(id) {
    return this.format(this.db.get('SELECT * FROM behaviour_profiles WHERE id = ?', [id]));
  }

  createProfile(data) {
    const slug = String(data.name)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || createId('profile');
    if (this.db.get('SELECT id FROM behaviour_profiles WHERE slug = ?', [slug])) {
      throw new ConflictError(`Profile with slug "${slug}" already exists`);
    }
    const id = createId('prof');
    const now = nowIso();
    this.db.run(
      `INSERT INTO behaviour_profiles (id, name, slug, category, description, is_builtin, settings_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`,
      [id, data.name, slug, data.category || 'custom', data.description || '', JSON.stringify(data.settings || {}), now, now]
    );
    return this.getProfile(id);
  }

  updateProfile(id, patch) {
    const existing = this.getProfile(id);
    if (!existing) throw new NotFoundError(`Behaviour profile "${id}" not found`);
    const next = {
      name: patch.name ?? existing.name,
      category: patch.category ?? existing.category,
      description: patch.description ?? existing.description,
      settings: patch.settings ? { ...existing.settings, ...patch.settings } : existing.settings,
    };
    this.db.run(
      `UPDATE behaviour_profiles SET name=?, category=?, description=?, settings_json=?, updated_at=? WHERE id=?`,
      [next.name, next.category, next.description, JSON.stringify(next.settings), nowIso(), id]
    );
    return this.getProfile(id);
  }

  duplicateProfile(id, newName) {
    const existing = this.getProfile(id);
    if (!existing) throw new NotFoundError(`Behaviour profile "${id}" not found`);
    const name = newName || `${existing.name} Copy ${Math.floor(Math.random() * 900 + 100)}`;
    return this.createProfile({
      name,
      category: existing.category,
      description: existing.description,
      settings: structuredClone(existing.settings),
    });
  }

  deleteProfile(id) {
    const existing = this.getProfile(id);
    if (!existing) throw new NotFoundError(`Behaviour profile "${id}" not found`);
    if (existing.isBuiltin) {
      throw new ValidationError('Built-in behaviour profiles cannot be deleted (duplicate them to customize)');
    }
    this.db.run('DELETE FROM behaviour_profiles WHERE id = ?', [id]);
    return { deleted: true, id };
  }
}

module.exports = { BehaviourService };
