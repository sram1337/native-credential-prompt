import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { PromptError } from './errors.mjs';
import { macosUI, makeUI, bindMacOS } from './macos.mjs';

const spec = {
  application: 'Test Client',
  service: 'accounts.example.org',
  action: 'Continue',
  title: 'Test Client sign-in',
  message: 'Enter your accounts.example.org credentials for Test Client.',
};
const labels = ['Username or email for ' + spec.service, 'Password'];
const sample = ['  user@example.org  ', '  T\ud83e\uddea\u00e9  '];

function fixture(overrides = {}) {
  const seen = { released: [], reads: [], cancelled: 0 };
  const native = {
    string: (s) => s,
    array: (a) => a,
    dictionary: (v) => v,
    responseKey: 'fields',
    create(_, timeout, flags, err, values) {
      Object.assign(seen, { timeout, flags, values });
      return 'notice';
    },
    receive(n, t, result) {
      result[0] = 0;
      return 0;
    },
    release: (p) => seen.released.push(p),
    cancel: () => seen.cancelled++,
    response(n, k, i) {
      seen.reads.push(i);
      return sample[i];
    },
    read: (s) => s,
    ...overrides,
  };
  return { seen, ui: makeUI(native) };
}
const isCode = (code) => (e) => e instanceof PromptError && e.code === code;

test('Mac dialog uses matching title, cancel, and secure second field only', async () => {
  const { seen, ui } = fixture();
  assert.deepEqual(await ui.ask(spec), { username: 'user@example.org', password: sample[1] });
  assert.equal(seen.flags, (1 << 17) | 3);
  assert.deepEqual(seen.values, [spec.title, spec.message, spec.action, 'Cancel', labels]);
  assert.deepEqual(seen.reads, [0, 1]);
  assert.equal(seen.cancelled, 0);
  assert.equal(seen.released.length, 9);
  assert.equal(seen.released[0], 'notice');
});
test('Same provider accepts a second service and a save action without retaining old labels', async () => {
  const { seen, ui } = fixture();
  assert.equal(ui.provider, 'macos');
  await ui.ask(spec);
  const other = {
    title: 'Other site',
    message: 'Verify your account',
    service: 'another.example.org',
    application: 'Test Client',
    action: 'Verify and save',
  };
  await ui.ask(other);
  assert.deepEqual(seen.values, [
    other.title,
    other.message,
    other.action,
    'Cancel',
    ['Username or email for another.example.org', 'Password'],
  ]);
});
test('Missing labels and unknown action stop before opening a dialog', async () => {
  const { seen, ui } = fixture();
  for (const bad of [{ title: '' }, { message: null }, { service: '' }, { action: 'Other' }])
    await assert.rejects(ui.ask({ ...spec, ...bad }), isCode('input'));
  assert.equal(seen.values, undefined);
});
test('Buttons other than Continue never read fields', async () => {
  for (const flag of [1, 2, 3, 0x20001]) {
    const { seen, ui } = fixture({
      receive(n, t, r) {
        r[0] = flag;
        return 0;
      },
    });
    await assert.rejects(ui.ask(spec), isCode('cancelled'));
    assert.deepEqual(seen.reads, []);
    assert.equal(seen.released.length, 9);
  }
});
test('Invalid fields cause no success result', async () => {
  for (const pair of [
    ['', 'x'],
    ['    ', 'x'],
    ['u', ''],
    ['u', 'x\0y'],
    ['a\nb', 'x'],
    ['u', 'x\x7f'],
  ]) {
    const { seen, ui } = fixture({ response: (n, k, i) => pair[i] });
    await assert.rejects(ui.ask(spec), isCode('input'));
    assert.equal(seen.released.length, 9);
  }
});
test('Field limits count UTF-16 units and preserve password spaces', async () => {
  const full = 'a'.repeat(1021) + '\ud83e\uddea';
  const { ui } = fixture({ response: () => full });
  assert.deepEqual(await ui.ask(spec), { username: full, password: full });
  for (const pair of [
    [full + 'a', 'x'],
    ['user', full + ' '],
  ]) {
    const { ui } = fixture({ response: (n, k, i) => pair[i] });
    await assert.rejects(ui.ask(spec), isCode('input'));
  }
});
test('Native failures are sanitized and outstanding requests cancelled', async () => {
  for (const [overrides, count, cancel] of [
    [{ create: () => null }, 8, 0],
    [{ receive: () => -1 }, 9, 1],
    [
      {
        create(a, t, f, e) {
          e[0] = -1;
          return 'notice';
        },
      },
      9,
      1,
    ],
    [
      {
        receive() {
          throw Error('fixture sentinel');
        },
      },
      9,
      1,
    ],
    [
      {
        response() {
          throw Error('fixture sentinel');
        },
      },
      9,
      0,
    ],
  ]) {
    const { seen, ui } = fixture(overrides);
    await assert.rejects(
      ui.ask(spec),
      (e) => isCode('failed')(e) && !e.message.includes('fixture sentinel'),
    );
    assert.equal(seen.released.length, count);
    assert.equal(seen.cancelled, cancel);
  }
});
test('Unsupported hosts never use a fallback', { skip: process.platform === 'darwin' }, () => {
  assert.throws(() => macosUI(), isCode('unavailable'));
});
test(
  'Real macOS CoreFoundation objects, with dispatch and response replaced',
  { skip: process.platform !== 'darwin' },
  async () => {
    const native = bindMacOS();
    const ffi = createRequire(import.meta.url)('koffi');
    const cf = ffi.load('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation');
    const get = cf.func('void *CFDictionaryGetValue(void *, void *)');
    const at = cf.func('void *CFArrayGetValueAtIndex(void *, long)');
    const type = cf.func('unsigned long CFUserNotificationGetTypeID()');
    assert.ok(type());
    const limit = native.string('t'.repeat(1021) + '\ud83e\uddea');
    const over = native.string('t'.repeat(1022) + '\ud83e\uddea');
    try {
      assert.equal(native.read(limit).length, 1023);
      assert.throws(() => native.read(over), isCode('input'));
      assert.throws(() => native.read(null), isCode('input'));
    } finally {
      native.release(limit);
      native.release(over);
    }
    const pair = sample.map(native.string);
    const values = [];
    const ui = makeUI({
      ...native,
      create(a, t, flags, e, dict) {
        const item = (key) =>
          get(dict, ffi.decode(cf.symbol('kCFUserNotification' + key + 'Key'), 'void *'));
        for (const key of [
          'AlertHeader',
          'AlertMessage',
          'DefaultButtonTitle',
          'AlternateButtonTitle',
        ])
          values.push(native.read(item(key)));
        const fields = item('TextFieldTitles');
        values.push([native.read(at(fields, 0)), native.read(at(fields, 1))]);
        return native.string('simulated notice');
      },
      receive(n, t, r) {
        r[0] = 0;
        return 0;
      },
      cancel() {},
      response: (n, k, i) => pair[i],
    });
    try {
      assert.deepEqual(await ui.ask(spec), { username: 'user@example.org', password: sample[1] });
      assert.deepEqual(values, [spec.title, spec.message, spec.action, 'Cancel', labels]);
    } finally {
      for (const value of pair) native.release(value);
    }
  },
);
