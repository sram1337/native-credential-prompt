import { test } from 'node:test';
import assert from 'node:assert/strict';
import { windowsUI, makeWindowsUI } from './windows.mjs';
import { PromptError } from './errors.mjs';

const copy = {
  title: 'Sign in to example.org for Sample App',
  message: 'Sample App will use your example.org account. Enter only credentials for example.org.',
};
const code = (expected) => (error) =>
  error instanceof PromptError &&
  error.code === expected &&
  !error.message.includes('sensitive-fixture');

function fixture({
  name = ' tester@example.org ',
  pass = '  test only ',
  domain = '',
  status = 0,
  fault,
} = {}) {
  const events = [],
    buffers = [],
    seen = {};
  const ui = makeWindowsUI({
    size: 40,
    show(info, err, auth, input, inSize, out, length, saveBox, flags) {
      Object.assign(seen, { info, err, auth, input, inSize, saveBox, flags });
      events.push('dialog');
      if (fault === 'show') throw Error('sensitive-fixture');
      if (status) return status;
      out[0] = Buffer.alloc(50, 12);
      buffers.push(out[0]);
      length[0] = 50;
      return 0;
    },
    unpack(flags, ptr, size, user, ul, dom, dl, password, pl) {
      events.push('unpack');
      Object.assign(seen, { lengths: [ul, dl, pl] });
      buffers.push(user, dom, password);
      user.write(name, 'utf16le');
      password.write(pass, 'utf16le');
      dom.write(domain, 'utf16le');
      if (fault === 'unpack') throw Error('sensitive-fixture');
      return fault === 'invalid' ? 0 : 1;
    },
    wipe(buffer, size) {
      events.push('wipe');
      buffer.fill(0, 0, size);
    },
    free(buffer) {
      events.push('free');
      seen.wiped = buffer.every((b) => b === 0);
      if (fault === 'free') throw Error('sensitive-fixture');
    },
  });
  return { events, buffers, seen, ui };
}

test('Windows generic dialog uses package labels, no prefill or save box and clears allocations', async () => {
  const { events, buffers, seen, ui } = fixture();
  assert.equal(ui.provider, 'windows');
  assert.deepEqual(await ui.ask(copy), {
    username: 'tester@example.org',
    password: '  test only ',
  });
  assert.deepEqual(seen, {
    info: {
      cbSize: 40,
      hwndParent: null,
      pszMessageText: copy.message,
      pszCaptionText: copy.title,
      hbmBanner: null,
    },
    err: 0,
    auth: [0],
    input: null,
    inSize: 0,
    saveBox: null,
    flags: 1,
    lengths: [[1024], [1024], [1024]],
    wiped: true,
  });
  assert.deepEqual(events, ['dialog', 'unpack', 'wipe', 'free']);
  assert.ok(buffers.every((b) => b.every((byte) => byte === 0)));
});
test('Windows cancels cleanly and maps failures to fixed errors', async () => {
  for (const options of [
    { status: 1223 },
    { status: 5 },
    { fault: 'show' },
    { fault: 'unpack' },
    { fault: 'invalid' },
    { fault: 'free' },
  ]) {
    const { ui, buffers, events } = fixture(options);
    await assert.rejects(ui.ask(copy), code(options.status === 1223 ? 'cancelled' : 'failed'));
    assert.ok(buffers.every((b) => b.every((byte) => byte === 0)));
    assert.deepEqual(events, buffers.length ? ['dialog', 'unpack', 'wipe', 'free'] : ['dialog']);
  }
});
test('Windows rejects domains, controls, empty and unterminated fields', async () => {
  for (const options of [
    { domain: 'SAMPLE' },
    { name: 'SAMPLE\\tester' },
    { name: ' ' },
    { name: '\ttest' },
    { pass: '' },
    { pass: 'a\nb' },
    { pass: 'x'.repeat(1024) },
  ]) {
    const { ui, buffers } = fixture(options);
    await assert.rejects(ui.ask(copy), code('input'));
    assert.ok(buffers.every((b) => b.every((byte) => byte === 0)));
  }
  const max = 'x'.repeat(1023);
  assert.equal((await fixture({ pass: max }).ui.ask(copy)).password.length, 1023);
});
test(
  'Windows declarations bind without requesting a dialog',
  { skip: process.platform !== 'win32' },
  () => {
    const ui = windowsUI();
    assert.equal(ui.provider, 'windows');
    assert.equal(typeof ui.ask, 'function');
  },
);
