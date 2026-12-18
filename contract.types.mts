import {
  promptCredentials,
  verifySaved,
  forgetSaved,
  PromptError,
  type Verify,
  type PromptResult,
  type SavedResult,
} from 'native-credential-prompt';

// Type checks only. Never run a real sign-in or store operation.
async function checkTypes() {
  const id = { application: 'Demo', service: 'example.org' };
  const check: Verify = async ({ username, password }) => Boolean(username && password);
  const dialog: Promise<PromptResult> = promptCredentials(id, check);
  const result: Promise<SavedResult> = verifySaved(id, check);
  const removed: Promise<boolean> = forgetSaved(id);
  promptCredentials({ ...id, mode: 'terminal' }, check);
  promptCredentials({ ...id, remember: true, allowToolkitFallback: true }, check);
  new PromptError('input');
  // @ts-expect-error No string or token as a verifier response.
  promptCredentials(id, ({ password }) => password);
  // @ts-expect-error Toolkit fallback does not apply to interactive terminal mode.
  promptCredentials({ ...id, mode: 'terminal', allowToolkitFallback: true }, check);
  // @ts-expect-error Dialog results must not expose credentials.
  (await dialog).password;
}
