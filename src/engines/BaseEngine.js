'use strict';

const { EventEmitter } = require('node:events');
const { UnsupportedCapabilityError } = require('../utils/errors');

/**
 * Shared interface implemented independently by JavaEngine (Mineflayer)
 * and BedrockEngine (bedrock-protocol). Never pretends unsupported
 * features work across editions.
 */
class BaseEngine extends EventEmitter {
  constructor(edition, botConfig, logger) {
    super();
    this.edition = edition;
    this.config = botConfig;
    this.logger = logger;
    this.state = 'offline'; // offline | connecting | online | disconnecting | error
    this.connectedAt = null;
    this.lastError = null;
    this.latencyMs = null;
  }

  getCapabilities() {
    return {};
  }

  hasCapability(cap) {
    return Boolean(this.getCapabilities()[cap]);
  }

  assertCapability(cap) {
    if (!this.hasCapability(cap)) {
      throw new UnsupportedCapabilityError(cap, this.edition);
    }
  }

  async connect() {
    throw new Error('connect() must be implemented by engine subclass');
  }

  async disconnect() {
    throw new Error('disconnect() must be implemented by engine subclass');
  }

  async sendChat(_message) {
    this.assertCapability('chat');
  }

  setMovement(_action, _active) {
    this.assertCapability('movement');
  }

  stopMovement() {
    this.assertCapability('movement');
  }

  async lookAt(_yaw, _pitch) {
    this.assertCapability('movement');
  }

  async goto(_x, _y, _z) {
    this.assertCapability('navigation');
  }

  async followPlayer(_username, _distance) {
    this.assertCapability('follow');
  }

  stopFollowing() {
    this.assertCapability('follow');
  }

  getInventory() {
    return { supported: this.hasCapability('inventory'), items: [] };
  }

  getWorldState() {
    return {
      supported: this.hasCapability('worldAwareness'),
      position: null,
      dimension: null,
      biome: null,
      timeOfDay: null,
      players: [],
      entities: [],
      blockBelow: null,
    };
  }

  getPlayers() {
    return [];
  }

  getHealth() {
    return { health: null, food: null, saturation: null };
  }

  getDiagnostics() {
    return {
      edition: this.edition,
      state: this.state,
      connectedAt: this.connectedAt,
      latencyMs: this.latencyMs,
      lastError: this.lastError,
      capabilities: this.getCapabilities(),
    };
  }
}

module.exports = { BaseEngine };
