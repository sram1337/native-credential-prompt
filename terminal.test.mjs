import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { makeTerminalUI, terminalUI } from './terminal.mjs';
import { PromptError } from './errors.mjs';

const copy = {
  title: 'Sign in to example.org for Sample App',
  message: 'Sample App will use your example.org account. Enter only credentials for example.org.',
};
const code = (expected) => (error) => error instanceof PromptError && error.code === expected;
function fixture() {
  const input = new PassThrough(),
    output = new PassThrough();
  const raw = [];
  input.isTTY = output.isTTY = true;
  input.setRawMode = (state) => {
    raw.push(state);
    input.isRaw = state;
  };
  let text = '';
  output.on('data', (chunk) => {
    text += chunk;
  });
  function restored() {
    assert.deepEqual(raw, [true, false]);
    assert.ok(input.isPaused());
    for (const event of ['data', 'error', 'close', 'end'])
      assert.equal(input.listenerCount(event), 0);
    for (const event of ['error', 'close']) assert.equal(output.listenerCount(event), 0);
    assert.ok(!text.includes('fixture-id') && !text.includes('fixture-pass'));
  }
  return { input, output, ui: makeTerminalUI(input, output), restored, display: () => text, raw };
}
test('explicit terminal masks both fields, handles Unicode edits and retains password spaces', async () => {
  assert.equal(terminalUI().provider, 'terminal');
  const { input, ui, display, restored } = fixture();
  const result = ui.ask(copy);
  input.write(' fixture-id@example.org \r');
  const emoji = Buffer.from('\u{1F9EA}');
  input.write(emoji.subarray(0, 2));
  input.write(emoji.subarray(2));
  input.write('\x7f  fixture-pass  \r');
  assert.deepEqual(await result, {
    username: 'fixture-id@example.org',
    password: '  fixture-pass  ',
  });
  assert.ok(display().includes(copy.title) && display().includes(copy.message));
  assert.equal(display().match(/Password/g).length, 1);
  restored();
});
test('terminal rejects non-interactive and already occupied streams', async () => {
  for (const configure of [
    (a) => (a.input.isTTY = false),
    (a) => (a.output.isTTY = false),
    (a) => (a.input.isRaw = true),
    (a) => a.input.on('data', () => {}),
    (a) => (a.input.setRawMode = undefined),
  ]) {
    const a = fixture();
    configure(a);
    await assert.rejects(a.ui.ask(copy), code('unavailable'));
    assert.equal(a.display(), '');
    assert.deepEqual(a.raw, []);
  }
});
test('no fields appear when the terminal silently refuses raw mode', async () => {
  const a = fixture();
  a.input.setRawMode = () => {};
  await assert.rejects(a.ui.ask(copy), code('unavailable'));
  assert.equal(a.display(), '');
  assert.equal(a.input.listenerCount('data'), 0);
});
test('terminal restores after Ctrl-C, Ctrl-D, EOF and stream errors', async () => {
  for (const end of ['\x03', '\x04', 'end', 'error']) {
    const { input, ui, restored } = fixture();
    const result = ui.ask(copy);
    input.write('fixture-id\r');
    input.write('fixture-pass');
    if (end === 'error') input.emit('error', Error('test'));
    else if (end === 'end') input.end();
    else input.write(end);
    await assert.rejects(result, code(end === 'error' ? 'failed' : 'cancelled'));
    restored();
  }
});
test('terminal rejects control characters, domain accounts, oversized and multiline input', async () => {
  for (const data of [
    '\r',
    'domain\\name\r',
    'username\npass\n',
    '\x1b',
    'x'.repeat(1022) + '\u{1F9EA}',
  ]) {
    const { input, ui, restored } = fixture();
    const result = ui.ask(copy);
    input.write(data);
    await assert.rejects(result, code('input'));
    restored();
  }
});
