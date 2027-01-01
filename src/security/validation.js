'use strict';

const { z } = require('zod');
const { ValidationError } = require('../utils/errors');
const { isValidHost } = require('../utils/helpers');

const hostSchema = z
  .string()
  .trim()
  .min(1, 'Host is required')
  .max(253)
  .refine(isValidHost, 'Invalid hostname or IP address');

const usernameSchema = z
  .string()
  .trim()
  .min(3, 'Username must be at least 3 characters')
  .max(16, 'Minecraft usernames must be at most 16 characters')
  .regex(/^[a-zA-Z0-9_]+$/, 'Username may only contain letters, numbers, and underscores');

const editionSchema = z.enum(['java', 'bedrock']);
const authModeSchema = z.enum(['offline', 'microsoft']);

const createServerSchema = z.object({
  name: z.string().trim().min(1).max(80),
  edition: editionSchema,
  host: hostSchema,
  port: z.coerce.number().int().min(1).max(65535),
  version: z.string().trim().min(1).max(32).default('auto'),
  authMode: authModeSchema.default('offline'),
  software: z.string().trim().max(40).default('vanilla'),
  description: z.string().trim().max(300).default(''),
  authorized: z.boolean().default(true),
});

const updateServerSchema = createServerSchema.partial();

const createBotSchema = z.object({
  username: usernameSchema,
  edition: editionSchema,
  serverId: z.string().trim().nullable().optional(),
  host: hostSchema.optional(),
  port: z.coerce.number().int().min(1).max(65535).optional(),
  version: z.string().trim().min(1).max(32).default('auto'),
  authMode: authModeSchema.default('offline'),
  behaviourProfileId: z.string().trim().nullable().optional(),
  autoReconnect: z.boolean().default(true),
  maxReconnectAttempts: z.coerce.number().int().min(0).max(20).default(5),
  home: z
    .object({
      x: z.coerce.number().finite(),
      y: z.coerce.number().finite(),
      z: z.coerce.number().finite(),
    })
    .nullable()
    .optional(),
  settings: z.record(z.string(), z.unknown()).default({}),
});

const updateBotSchema = createBotSchema.partial();

const createGroupSchema = z.object({
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(240).default(''),
  colour: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#22c55e'),
  botIds: z.array(z.string()).default([]),
});

const createProfileSchema = z.object({
  name: z.string().trim().min(1).max(60),
  category: z.string().trim().min(1).max(30).default('custom'),
  description: z.string().trim().max(300).default(''),
  settings: z.record(z.string(), z.unknown()).default({}),
});

const updateProfileSchema = createProfileSchema.partial();

const movementSchema = z.object({
  action: z.enum([
    'forward', 'back', 'left', 'right', 'jump', 'sprint', 'sneak',
    'stop', 'look', 'follow', 'unfollow', 'goto', 'home',
  ]),
  active: z.boolean().optional(),
  durationMs: z.coerce.number().int().min(50).max(30000).optional(),
  yaw: z.coerce.number().finite().optional(),
  pitch: z.coerce.number().finite().optional(),
  target: z.string().trim().max(32).optional(),
  distance: z.coerce.number().finite().min(1).max(32).optional(),
  x: z.coerce.number().finite().optional(),
  y: z.coerce.number().finite().optional(),
  z: z.coerce.number().finite().optional(),
});

const chatSendSchema = z.object({
  message: z.string().trim().min(1).max(240),
});

const createChatRuleSchema = z.object({
  name: z.string().trim().min(1).max(80),
  enabled: z.boolean().default(true),
  ruleType: z.enum(['welcome', 'auto_reply', 'command_trigger', 'interval', 'filter']),
  triggerPattern: z.string().max(200).default(''),
  matchMode: z.enum(['exact', 'contains', 'starts_with', 'regex']).default('contains'),
  responseTemplate: z.string().max(240).default(''),
  playerFilter: z.string().max(64).default(''),
  cooldownMs: z.coerce.number().int().min(1000).max(3600000).default(5000),
  botId: z.string().nullable().optional(),
});

const createEventRuleSchema = z.object({
  name: z.string().trim().min(1).max(80),
  enabled: z.boolean().default(true),
  eventName: z.string().trim().min(1).max(60),
  condition: z.record(z.string(), z.unknown()).default({}),
  actionType: z.enum(['log', 'chat', 'goHome', 'stopMovement', 'pauseAutomation', 'resumeAutomation', 'enqueueTask', 'runScript']),
  actionPayload: z.record(z.string(), z.unknown()).default({}),
  cooldownMs: z.coerce.number().int().min(500).max(3600000).default(3000),
  botId: z.string().nullable().optional(),
});

const createTaskSchema = z.object({
  botId: z.string().trim().min(1),
  type: z.string().trim().min(1).max(40),
  label: z.string().trim().min(1).max(120),
  payload: z.record(z.string(), z.unknown()).default({}),
  priority: z.coerce.number().int().min(1).max(10).default(5),
});

const createScriptSchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).default(''),
  triggerEvent: z.string().trim().min(1).max(60).default('manual'),
  code: z.string().min(1).max(50000),
  variables: z.record(z.string(), z.unknown()).default({}),
  priority: z.coerce.number().int().min(1).max(10).default(5),
  enabled: z.boolean().default(false),
  paused: z.boolean().default(false),
});

const updateScriptSchema = createScriptSchema.partial();

const commandSchema = z.object({
  command: z.string().trim().min(1).max(400),
});

const aiAdviceSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  botId: z.string().trim().min(1).max(128).optional(),
});

function parseBody(schema, data) {
  const result = schema.safeParse(data);
  if (!result.success) {
    const issues = result.error.issues || result.error.errors || [];
    const details = issues.map((i) => ({
      path: Array.isArray(i.path) ? i.path.join('.') : String(i.path || ''),
      message: i.message,
    }));
    throw new ValidationError(details[0]?.message || 'Invalid request data', details);
  }
  return result.data;
}

module.exports = {
  parseBody,
  createServerSchema,
  updateServerSchema,
  createBotSchema,
  updateBotSchema,
  createGroupSchema,
  createProfileSchema,
  updateProfileSchema,
  movementSchema,
  chatSendSchema,
  createChatRuleSchema,
  createEventRuleSchema,
  createTaskSchema,
  createScriptSchema,
  updateScriptSchema,
  commandSchema,
  aiAdviceSchema,
};
