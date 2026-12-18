import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as api from 'native-credential-prompt';

const target = { application: 'Demo CLI', service: 'example.org' };

test('only the sign-in API is exported', async () => {
  assert.deepEqual(Object.keys(api).sort(), [
    'PromptError',
    'forgetSaved',
    'promptCredentials',
    'verifySaved',
  ]);
  await assert.rejects(import('native-credential-prompt/windows.mjs'), {
    code: 'ERR_PACKAGE_PATH_NOT_EXPORTED',
  });
});

test('untrusted labels and arbitrary prompt copy fail before opening any UI', async () => {
  for (const override of [
    { title: 'another title' },
    { message: 'other instructions' },
    { application: 'app\u202e' },
    { service: 'user@example.org' },
    { service: 'example.org/other' },
    { application: 'name\nname' },
    { service: 'a..example.org' },
    { remember: 'true' },
    { mode: 'terminal', allowToolkitFallback: true },
  ]) {
    await assert.rejects(
      api.promptCredentials({ ...target, ...override }, () => true),
      (e) => e instanceof api.PromptError && e.code === 'options',
    );
  }
});

test('terminal mode refuses pipes and produces no prompt', () => {
  const code = `
    import { promptCredentials } from 'native-credential-prompt';
    try {
      await promptCredentials({application:'Demo',service:'example.org',mode:'terminal'},()=>true);
      process.exitCode = 1;
    } catch (error) {
      if (error.code !== 'unavailable') process.exitCode = 2;
    }`;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    encoding: 'utf8',
    input: '',
    timeout: 5000,
    cwd: import.meta.dirname,
  });
  assert.equal(result.status, 0);
  assert.equal(result.stderr + result.stdout, '');
});
