import { isMainThread } from 'node:worker_threads';
import { createClient } from './core.mjs';
import { PromptError } from './errors.mjs';
import { openStore } from './keyring.mjs';

async function resolveUI({ mode, allowToolkitFallback }) {
  if (!isMainThread) throw new PromptError('unavailable');
  if (mode === 'terminal') return (await import('./terminal.mjs')).terminalUI();
  switch (process.platform) {
    case 'win32':
      return (await import('./windows.mjs')).windowsUI();
    case 'darwin':
      return (await import('./macos.mjs')).macosUI();
    case 'linux':
      return (await import('./linux.mjs')).linuxUI({ allowToolkitFallback });
    default:
      throw new PromptError('unavailable');
  }
}

export { PromptError };
export const { promptCredentials, verifySaved, forgetSaved } = createClient({
  resolveUI,
  openStore,
});
