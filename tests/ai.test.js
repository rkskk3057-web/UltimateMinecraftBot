'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { AIProviderService } = require('../src/ai/AIProviderService');

const providerCases = [
  {
    provider: 'openai',
    response: { choices: [{ message: { content: 'Use a shield and retreat.' } }] },
    hasAuth: (request) => request.headers.Authorization === 'Bearer test-key',
  },
  {
    provider: 'anthropic',
    response: { content: [{ type: 'text', text: 'Keep food ready.' }] },
    hasAuth: (request) => request.headers['x-api-key'] === 'test-key',
  },
  {
    provider: 'gemini',
    response: { candidates: [{ content: { parts: [{ text: 'Stay near cover.' }] } }] },
    hasAuth: (request) => request.headers['x-goog-api-key'] === 'test-key' && !request.url.includes('test-key'),
  },
];

for (const testCase of providerCases) {
  test(`AI provider formats ${testCase.provider} requests and extracts advice`, async () => {
    let captured;
    const service = new AIProviderService(
      { provider: testCase.provider, model: 'test-model', apiKey: 'test-key' },
      async (url, options) => {
        captured = { url, headers: options.headers, body: JSON.parse(options.body) };
        return new Response(JSON.stringify(testCase.response), { status: 200 });
      }
    );

    const result = await service.getAdvice({
      question: 'How can I survive at night?',
      context: { edition: 'java', health: 8 },
    });
    assert.equal(result.provider, testCase.provider);
    assert.equal(result.model, 'test-model');
    assert.ok(result.advice.length > 0);
    assert.equal(testCase.hasAuth(captured), true);
    assert.match(JSON.stringify(captured.body), /How can I survive at night/);
    assert.match(JSON.stringify(captured.body), /health/);
    assert.match(JSON.stringify(captured.body), /8/);
    assert.equal(JSON.stringify(captured.body).includes('test-key'), false);
  });
}

test('AI provider status never exposes API keys and missing configuration fails explicitly', async () => {
  const service = new AIProviderService({ provider: 'openai', model: 'test-model', apiKey: 'secret-value' });
  assert.equal(service.getStatus().available, true);
  assert.equal(JSON.stringify(service.getStatus()).includes('secret-value'), false);

  const unavailable = new AIProviderService({ provider: 'none' });
  assert.equal(unavailable.getStatus().available, false);
  await assert.rejects(
    unavailable.getAdvice({ question: 'What should the bot do?' }),
    (error) => error.statusCode === 503 && error.code === 'AI_PROVIDER_UNAVAILABLE'
  );
});

test('AI provider surfaces HTTP failures without exposing provider response bodies', async () => {
  const service = new AIProviderService(
    { provider: 'openai', model: 'test-model', apiKey: 'test-key' },
    async () => new Response('provider details containing a secret', { status: 429 })
  );
  await assert.rejects(
    service.getAdvice({ question: 'Give a safe suggestion.' }),
    (error) => error.statusCode === 502 && error.message.includes('HTTP 429')
  );
});

test('AI provider enforces its hourly request budget before making another call', async () => {
  let calls = 0;
  const service = new AIProviderService(
    { provider: 'openai', model: 'test-model', apiKey: 'test-key', maxRequestsPerHour: 1 },
    async () => {
      calls += 1;
      return new Response(JSON.stringify({ choices: [{ message: { content: 'Use cover.' } }] }), { status: 200 });
    }
  );

  await service.getAdvice({ question: 'First question' });
  await assert.rejects(
    service.getAdvice({ question: 'Second question' }),
    (error) => error.statusCode === 429 && error.code === 'AI_RATE_LIMITED'
  );
  assert.equal(calls, 1);
});

test('AI provider falls back to the next configured service after quota exhaustion', async () => {
  const attempts = [];
  const service = new AIProviderService({
    provider: 'auto',
    providers: [
      { provider: 'openai', model: 'fast-openai', apiKey: 'openai-test-key' },
      { provider: 'anthropic', model: 'fast-anthropic', apiKey: 'anthropic-test-key' },
      { provider: 'gemini', model: 'fast-gemini', apiKey: 'gemini-test-key' },
    ],
  }, async (url, options) => {
    attempts.push(url);
    assert.equal(JSON.parse(options.body).max_tokens ?? JSON.parse(options.body).generationConfig?.maxOutputTokens, 300);
    if (url.includes('api.openai.com')) return new Response('quota exhausted', { status: 429 });
    if (url.includes('api.anthropic.com')) {
      return new Response(JSON.stringify({ content: [{ type: 'text', text: 'Keep a shield ready.' }] }), { status: 200 });
    }
    throw new Error('Unexpected provider should not be called');
  });

  assert.deepEqual(service.getStatus().providers.map(({ provider }) => provider), ['openai', 'anthropic', 'gemini']);
  const result = await service.getAdvice({ question: 'How do I stay safe?' });
  assert.equal(result.provider, 'anthropic');
  assert.equal(result.model, 'fast-anthropic');
  assert.equal(attempts.length, 2);
  assert.ok(attempts[0].includes('api.openai.com'));
  assert.ok(attempts[1].includes('api.anthropic.com'));
});

test('AI provider tries the final fallback and reports service exhaustion without leaking secrets', async () => {
  let calls = 0;
  const service = new AIProviderService({
    provider: 'auto',
    providers: [
      { provider: 'openai', model: 'model-a', apiKey: 'key-a' },
      { provider: 'gemini', model: 'model-b', apiKey: 'key-b' },
    ],
  }, async () => {
    calls += 1;
    return new Response('private provider payload', { status: 429 });
  });

  await assert.rejects(
    service.getAdvice({ question: 'Need advice' }),
    (error) => error.statusCode === 502 && !error.message.includes('private provider payload') && !error.message.includes('key-')
  );
  assert.equal(calls, 2);
});
