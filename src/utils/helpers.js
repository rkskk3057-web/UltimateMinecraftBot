'use strict';

const crypto = require('node:crypto');

function createId(prefix = '') {
  const raw = crypto.randomBytes(6).toString('hex');
  return prefix ? `${prefix}_${raw}` : raw;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function safeJsonParse(value, fallback = null) {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

function clamp(num, min, max) {
  const n = Number(num);
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function nowIso() {
  return new Date().toISOString();
}

function sanitizeUsername(name) {
  const cleaned = String(name || '').trim().replace(/[^a-zA-Z0-9_]/g, '');
  return cleaned.slice(0, 16);
}

function isValidHost(host) {
  if (typeof host !== 'string') return false;
  const h = host.trim();
  if (!h || h.length > 253) return false;
  // Disallow whitespace, URL schemes, path separators, shell chars
  if (/[\s/\\:@?#!$`;&|<>'"]/.test(h)) return false;
  return /^[a-zA-Z0-9._-]+$/.test(h) || /^\[[a-fA-F0-9:]+\]$/.test(h);
}

function maskSecret(str) {
  if (!str || typeof str !== 'string') return '';
  if (str.length <= 6) return '***';
  return `${str.slice(0, 3)}...${str.slice(-3)}`;
}

function distance3D(a, b) {
  if (!a || !b) return Infinity;
  const dx = (a.x ?? 0) - (b.x ?? 0);
  const dy = (a.y ?? 0) - (b.y ?? 0);
  const dz = (a.z ?? 0) - (b.z ?? 0);
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function roundPos(pos) {
  if (!pos) return null;
  return {
    x: Number((pos.x ?? 0).toFixed(2)),
    y: Number((pos.y ?? 0).toFixed(2)),
    z: Number((pos.z ?? 0).toFixed(2)),
  };
}

module.exports = {
  createId,
  sleep,
  safeJsonParse,
  clamp,
  nowIso,
  sanitizeUsername,
  isValidHost,
  maskSecret,
  distance3D,
  roundPos,
};
