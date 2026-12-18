import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeUI, linuxUI, kdeUI, desktop } from './linux.mjs';
import { PromptError } from './errors.mjs';

const labels = Object.freeze({
  title: 'Credentials for Test Application',
  service: 'example.invalid',
  application: 'Test Application',
  message: 'Enter credentials for example.invalid.',
  action: 'Verify and save',
});

function fake(
  { response = -5, user = '  sample  ', password = ' x ', display = true } = {},
  system,
) {
  const calls = [];
  let count = 0;
  const methods = {
    init: () => display,
    dialog: () => 1,
    content: () => 2,
    entry: () => ++count,
    get: (id) => (id === 1 ? user : password),
    run: () => response,
  };
  const ui = makeUI(
    new Proxy(methods, {
      get(target, key) {
        return (...args) => {
          calls.push([key, ...args]);
          return target[key]?.(...args);
        };
      },
    }),
    system,
  );
  return { ui, calls };
}

test('Linux GTK identifies the account, masks before display, clears both widgets', async () => {
  const { ui, calls } = fake();
  assert.deepEqual(await ui.ask(labels), { username: 'sample', password: ' x ' });
  const shown = calls.findIndex(([op]) => op === 'show');
  const before = calls.slice(0, shown);
  assert.ok(shown > 0 && before.some(([op, , title]) => op === 'title' && title === labels.title));
  assert.ok(before.some(([op, text]) => op === 'label' && text === labels.message));
  assert.ok(before.some(([op, id, val]) => op === 'visible' && id === 2 && val === 0));
  assert.ok(before.some(([op, id, val]) => op === 'purpose' && id === 2 && val === 8));
  assert.deepEqual(calls.slice(-3), [
    ['set', 2, ''],
    ['set', 1, ''],
    ['destroy', 1],
  ]);
});

test('Linux cancel, window close, missing display and unknown responses do not read fields', async () => {
  for (const [config, code] of [
    [{ response: -6 }, 'cancelled'],
    [{ response: -4 }, 'cancelled'],
    [{ display: false }, 'unavailable'],
    [{ response: -1 }, 'failed'],
    [{ response: 0 }, 'failed'],
  ]) {
    const { ui, calls } = fake(config);
    await assert.rejects(ui.ask(labels), (e) => e instanceof PromptError && e.code === code);
    assert.ok(!calls.some(([op]) => op === 'get'));
    if (config.response === -1) assert.equal(calls.at(-1)[0], 'run');
    else if (config.display === false) assert.equal(calls.length, 1);
    else
      assert.deepEqual(calls.slice(-3), [
        ['set', 2, ''],
        ['set', 1, ''],
        ['destroy', 1],
      ]);
  }
});

test('Linux rejects empty or malformed fields and conceals toolkit errors', async () => {
  for (const config of [{ user: ' ' }, { user: 'a\\b' }, { password: '' }, { password: 'a\nb' }]) {
    const { ui, calls } = fake(config);
    await assert.rejects(ui.ask(labels), { code: 'input' });
    assert.deepEqual(calls.slice(-3), [
      ['set', 2, ''],
      ['set', 1, ''],
      ['destroy', 1],
    ]);
  }
  const ui = makeUI({
    init() {
      throw new Error('internal test error');
    },
  });
  await assert.rejects(
    ui.ask(labels),
    (e) => e.code === 'failed' && !e.message.includes('internal test error'),
  );
});

test('Linux accepts an email as the username and leaves password whitespace intact', async () => {
  const { ui } = fake({ user: 'sample@example.invalid' });
  assert.deepEqual(await ui.ask(labels), { username: 'sample@example.invalid', password: ' x ' });
});

test('Linux desktop selection', () => {
  assert.equal(desktop('ubuntu:GNOME'), 'gnome');
  assert.equal(desktop('KDE'), 'kde');
  assert.equal(desktop('Xfce'), 'gtk');
});

test('GNOME asks only for a username in GTK, then opens and closes a system prompt', async () => {
  for (const [value, code] of [
    ['xyz', null],
    [null, 'cancelled'],
    ['', 'input'],
    [false, 'failed'],
  ]) {
    const calls = [];
    const system = new Proxy(
      {},
      {
        get:
          (_, op) =>
          (...args) => {
            calls.push(op);
            if (op === 'open') return 1;
            if (op === 'run') {
              if (value === false) args[2][0] = 1;
              return value;
            }
          },
      },
    );
    const { ui, calls: widgets } = fake({}, system);
    if (code) await assert.rejects(ui.ask(labels), { code });
    else assert.deepEqual(await ui.ask(labels), { username: 'sample', password: 'xyz' });
    assert.equal(widgets.filter(([op]) => op === 'entry').length, 1);
    assert.deepEqual(calls.slice(-2), ['close', 'unref']);
    assert.equal(calls.includes('free'), value === false);
    const before = calls.length;
    await assert.rejects(fake({ response: -6 }, system).ui.ask(labels), { code: 'cancelled' });
    assert.equal(calls.length, before);
  }
});

test('GNOME retains normal text and wraps maximum-length service and consent', async () => {
  for (const long of [false, true]) {
    const application = long ? 'M'.repeat(48) : labels.application;
    const service = long ? 'w'.repeat(63) + '.' + 'v'.repeat(32) : labels.service;
    const title = 'Sign in to ' + service + ' for ' + application;
    const message =
      application +
      ' requests your ' +
      service +
      ' credentials. Verify and save in the OS keyring.';
    const captured = {};
    const system = new Proxy(
      {},
      {
        get: (_, op) => (_, value) => {
          captured[op] = value;
          if (op === 'open') return 1;
          if (op === 'run') return 'xyz';
        },
      },
    );
    await fake({}, system).ui.ask({ application, service, title, message, action: labels.action });
    assert.equal(captured.action, labels.action);
    if (long) {
      assert.ok(captured.title.length < 64 && captured.message.length < 64);
      assert.ok(captured.description.split('\n').every((line) => line.length <= 54));
      assert.equal(captured.description.replace(/\s/g, ''), message.replace(/\s/g, ''));
    } else {
      assert.equal(captured.title, title);
      assert.equal(captured.description, message);
    }
  }
});

test('KDE adapter clears both buffers on submit, cancel and error', async () => {
  for (const [result, code] of [
    [1, null],
    [0, 'cancelled'],
    [2, 'input'],
    [-1, 'failed'],
  ]) {
    let u, p;
    const ui = kdeUI((title, message, action, user, password) => {
      assert.equal(action, labels.action);
      u = user;
      p = password;
      u.write('abc');
      p.write('xyz');
      return result;
    });
    if (code) await assert.rejects(ui.ask(labels), { code });
    else assert.deepEqual(await ui.ask(labels), { username: 'abc', password: 'xyz' });
    assert.ok(!u.some(Boolean) && !p.some(Boolean));
  }
});

// Opt in only inside disposable Xvfb. No storage or external service calls.
test(
  'Linux desktop dialog on disposable Xvfb',
  { skip: process.env.NCP_TEST_XVFB !== '1' },
  async () => {
    const expected = desktop(process.env.XDG_CURRENT_DESKTOP);
    if (expected === 'gtk') {
      assert.throws(() => linuxUI(), { code: 'unavailable' });
      assert.throws(() => linuxUI({ allowToolkitFallback: 'true' }), { code: 'unavailable' });
    }
    const ui = linuxUI({ allowToolkitFallback: expected === 'gtk' });
    assert.equal(ui.provider, expected);
    const pair = await ui.ask(labels);
    assert.ok(pair.username === 'abc' && pair.password === 'xyz');
    await assert.rejects(ui.ask(labels), { code: 'cancelled' });
    const next = await ui.ask({ ...labels, action: 'Continue' });
    assert.ok(next.username === 'def' && next.password === 'uvw');
  },
);
