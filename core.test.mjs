import { test } from 'node:test';
import { inspect } from 'node:util';
import assert from 'node:assert/strict';
import { createClient } from './core.mjs';
import { PromptError } from './errors.mjs';

const options = { application: 'Example App', service: 'example.org' };
const identity = { username: 'fixture@example.org', password: '  synthetic-42  ' };
const yes = () => true;
const sentinel = 'private-fixture-diagnostic';
const fail = () => {
  throw new Error(sentinel);
};

function errorCode(code) {
  return (error) => {
    assert.ok(error instanceof PromptError);
    assert.equal(error.code, code);
    assert.equal(error.message, new PromptError(code).message);
    for (const text of [error.message, error.stack, JSON.stringify(error)]) {
      for (const secret of [identity.username, identity.password.trim(), sentinel])
        assert.ok(!text.includes(secret), 'unexpected private content in error');
    }
    assert.equal(error.cause, undefined);
    return true;
  };
}

function fixture({
  initial = null,
  provider = 'macos',
  ask,
  open,
  resolve,
  get,
  set,
  remove,
} = {}) {
  const calls = [];
  let saved = initial && { ...initial };
  const observations = { calls };
  const api = createClient({
    async resolveUI(config) {
      calls.push('resolve');
      observations.config = { ...config };
      if (resolve) return resolve(config);
      return {
        provider,
        async ask(labels) {
          calls.push('ask');
          observations.labels = { ...labels };
          return ask ? ask(labels) : { ...identity };
        },
      };
    },
    async openStore(scope) {
      calls.push('open');
      observations.scope = { ...scope };
      if (open) return open(scope);
      return {
        async get() {
          calls.push('get');
          return get ? get() : saved && { ...saved };
        },
        async set(pair) {
          calls.push('set');
          if (set) return set(pair);
          saved = { ...pair };
        },
        async delete() {
          calls.push('delete');
          if (remove) return remove();
          const present = saved !== null;
          saved = null;
          return present;
        },
      };
    },
  });
  return { ...api, seen: observations, snapshot: () => saved && { ...saved } };
}

test('By default a prompt accepts email and preserves password spaces without touching storage', async () => {
  const c = fixture();
  const result = await c.promptCredentials(options, (pair) => {
    c.seen.calls.push('verify');
    assert.deepEqual(pair, identity);
    return true;
  });
  assert.deepEqual(result, { status: 'accepted', provider: 'macos' });
  assert.deepEqual(c.seen.calls, ['resolve', 'ask', 'verify']);
  assert.equal(c.snapshot(), null);
  assert.equal(c.seen.config.mode, 'desktop');
  assert.equal(c.seen.config.allowToolkitFallback, false);
  const { title, message, service, application, action } = c.seen.labels;
  assert.equal(action, 'Continue');
  assert.equal(service, options.service);
  assert.equal(application, options.application);
  assert.ok(title && message);
  assert.ok((title + ' ' + message).includes(options.application));
  assert.ok((title + ' ' + message).includes(options.service));
});

test('credential details are omitted from Node inspection and references released', async () => {
  let copy;
  await fixture().promptCredentials(options, (pair) => {
    copy = pair;
    assert.equal(inspect(pair), '[sign-in details]');
    return true;
  });
  assert.equal(copy.password, '');
  assert.equal(copy.username, '');
});

test('long identities fit the Windows caption without losing the service or application', async () => {
  const c = fixture();
  const service = 'demo.'.repeat(17) + 'example.org';
  const application = 'A'.repeat(48);
  await c.promptCredentials({ application, service }, yes);
  assert.ok(c.seen.labels.title.length <= 128);
  assert.ok(c.seen.labels.message.includes(application) && c.seen.labels.message.includes(service));
});

test('Explicit UI selection passes through to the resolver', async () => {
  for (const [mode, allowToolkitFallback, provider] of [
    ['terminal', false, 'terminal'],
    ['desktop', true, 'gtk'],
  ]) {
    const c = fixture({ provider });
    const result = await c.promptCredentials({ ...options, mode, allowToolkitFallback }, yes);
    assert.deepEqual(c.seen.config, { mode, allowToolkitFallback });
    assert.deepEqual(result, { status: 'accepted', provider });
    assert.deepEqual(c.seen.calls, ['resolve', 'ask']);
  }
});

test('Cancel skips verification, storage operations and retry even when fallback is allowed', async () => {
  for (const remember of [false, true]) {
    const c = fixture({
      ask() {
        throw new PromptError('cancelled');
      },
    });
    const result = await c.promptCredentials(
      { ...options, remember, allowToolkitFallback: true },
      fail,
    );
    assert.deepEqual(result, { status: 'cancelled', provider: 'macos' });
    // Opting in permits checking backend availability, never reading or saving on cancel.
    const actions = c.seen.calls.filter((name) => !remember || name !== 'open');
    assert.deepEqual(actions, ['resolve', 'ask']);
  }
});

test('Inherited preferences cannot enable storage or alternate prompts', async () => {
  const c = fixture();
  const settings = Object.assign(
    Object.create({ remember: true, mode: 'terminal', allowToolkitFallback: true }),
    options,
  );
  await c.promptCredentials(settings, yes);
  assert.deepEqual(c.seen.config, { mode: 'desktop', allowToolkitFallback: false });
  assert.deepEqual(c.seen.calls, ['resolve', 'ask']);
});

test('Verification receives an independent copy and cannot redirect the saved account', async () => {
  const c = fixture();
  await c.promptCredentials({ ...options, service: 'EXAMPLE.ORG', remember: true }, (pair) => {
    pair.username = 'replacement';
    pair.password = 'changed';
    return true;
  });
  assert.deepEqual(c.seen.scope, options);
  assert.deepEqual(c.snapshot(), identity);
  assert.deepEqual(await c.verifySaved(options, (pair) => pair.username === identity.username), {
    status: 'accepted',
    provider: 'keyring',
  });
});

test('Only explicit acceptance saves a copy, after async verification, in the correct scope', async () => {
  const source = { ...identity };
  const c = fixture({ ask: () => source });
  const result = await c.promptCredentials({ ...options, remember: true }, async (pair) => {
    c.seen.calls.push('verify');
    assert.notEqual(pair, source);
    assert.deepEqual(pair, identity);
    await Promise.resolve();
    c.seen.calls.push('accepted');
    return true;
  });
  assert.deepEqual(result, { status: 'accepted', provider: 'macos' });
  assert.equal(c.seen.labels.action, 'Verify and save');
  assert.deepEqual(c.seen.scope, options);
  assert.deepEqual(c.snapshot(), identity);
  assert.ok(c.seen.calls.indexOf('set') > c.seen.calls.indexOf('accepted'));
  assert.equal(c.seen.calls.filter((x) => x === 'set').length, 1);
  assert.deepEqual(
    await c.verifySaved(options, (pair) => {
      assert.deepEqual(pair, identity);
      return true;
    }),
    { status: 'accepted', provider: 'keyring' },
  );
  assert.equal(await c.forgetSaved(options), true);
  assert.equal(c.snapshot(), null);
  assert.equal(await c.forgetSaved(options), false);
  assert.deepEqual(await c.verifySaved(options, fail), { status: 'missing', provider: 'keyring' });
  assert.equal(c.seen.calls.filter((x) => x === 'ask').length, 1);
});

test('Rejection keeps existing saved credentials without retry, replacement or deletion', async () => {
  const previous = { username: 'before', password: 'old-synthetic' };
  const c = fixture({ initial: previous });
  assert.deepEqual(await c.promptCredentials({ ...options, remember: true }, async () => false), {
    status: 'rejected',
    provider: 'macos',
  });
  assert.deepEqual(await c.verifySaved(options, () => false), {
    status: 'rejected',
    provider: 'keyring',
  });
  assert.deepEqual(c.snapshot(), previous);
  assert.ok(!c.seen.calls.includes('delete') && !c.seen.calls.includes('set'));
  assert.equal(c.seen.calls.filter((x) => x === 'ask').length, 1);
});

test('Invalid options, URLs and missing callbacks fail before any adapter is called', async () => {
  const c = fixture();
  for (const bad of [
    { application: '' },
    { application: '\ninvalid' },
    { service: '' },
    { service: 'https://example.org' },
    { service: 'example.org/path' },
    { service: 'name@example.org' },
    { service: 'example.org:443' },
    { mode: 'terminal', allowToolkitFallback: true },
    { mode: 'automatic' },
    { allowToolkitFallback: 1 },
    { remember: 'yes' },
    { title: 'Custom dialog' },
  ])
    await assert.rejects(c.promptCredentials({ ...options, ...bad }, yes), errorCode('options'));
  await assert.rejects(c.promptCredentials(options, null), errorCode('options'));
  await assert.rejects(c.verifySaved(options, null), errorCode('options'));
  await assert.rejects(
    c.forgetSaved({ ...options, service: 'https://example.org' }),
    errorCode('options'),
  );
  assert.deepEqual(c.seen.calls, []);
});

test('Bad provider fields are refused before verification', async () => {
  for (const pair of [
    { username: ' ', password: 'x' },
    { username: 'u', password: '' },
    { username: 'u', password: 'a\0b' },
    { username: 'u', password: 'x'.repeat(1024) },
    { username: 'u'.repeat(1024), password: 'x' },
  ]) {
    const c = fixture({ ask: () => ({ ...pair }) });
    await assert.rejects(c.promptCredentials(options, fail), errorCode('input'));
    assert.deepEqual(c.seen.calls, ['resolve', 'ask']);
  }
});

test('A verification exception or nonboolean result cannot authorize saving', async () => {
  for (const verify of [
    fail,
    () => 1,
    () => undefined,
    async () => ({ ok: true }),
    async () => 'false',
    async () => fail(),
  ]) {
    const c = fixture({ initial: identity });
    await assert.rejects(
      c.promptCredentials({ ...options, remember: true }, verify),
      errorCode('verification'),
    );
    await assert.rejects(c.verifySaved(options, verify), errorCode('verification'));
    assert.ok(!c.seen.calls.includes('set') && !c.seen.calls.includes('delete'));
  }
});

test('Native and storage failures return fixed diagnostics without automatic fallback', async () => {
  const unavailable = fixture({
    resolve() {
      throw new PromptError('unavailable');
    },
  });
  await assert.rejects(unavailable.promptCredentials(options, yes), errorCode('unavailable'));
  assert.deepEqual(unavailable.seen.calls, ['resolve']);
  const broken = fixture({ ask: fail });
  await assert.rejects(broken.promptCredentials(options, yes), errorCode('failed'));
  assert.deepEqual(broken.seen.calls, ['resolve', 'ask']);
  for (const method of ['open', 'set', 'get', 'remove']) {
    const c = fixture({ [method]: fail });
    const op =
      method === 'get'
        ? c.verifySaved(options, yes)
        : method === 'remove'
          ? c.forgetSaved(options)
          : c.promptCredentials({ ...options, remember: true }, yes);
    await assert.rejects(op, errorCode('storage'));
  }
});

test('Malformed saved data cannot reach the verifier', async () => {
  for (const initial of [
    { username: '', password: 'x' },
    { username: 'example', password: 7 },
  ]) {
    const c = fixture({ initial });
    await assert.rejects(c.verifySaved(options, fail), errorCode('storage'));
    assert.deepEqual(c.seen.calls, ['open', 'get']);
  }
});

test('A pending prompt rejects concurrent prompts and releases the guard after completion', async () => {
  let start, finish;
  const started = new Promise((resolve) => {
    start = resolve;
  });
  const pending = new Promise((resolve) => {
    finish = resolve;
  });
  const c = fixture({
    ask: async () => {
      start();
      await pending;
      return { ...identity };
    },
  });
  const first = c.promptCredentials(options, yes);
  await started;
  try {
    await assert.rejects(c.promptCredentials(options, yes), errorCode('busy'));
    await assert.rejects(c.forgetSaved(options), errorCode('busy'));
    await assert.rejects(c.verifySaved(options, yes), errorCode('busy'));
    assert.deepEqual(c.seen.calls, ['resolve', 'ask']);
  } finally {
    finish();
  }
  assert.deepEqual(await first, { status: 'accepted', provider: 'macos' });
  await assert.rejects(c.promptCredentials(options, fail), errorCode('verification'));
  assert.deepEqual(await c.promptCredentials(options, yes), {
    status: 'accepted',
    provider: 'macos',
  });
});
