import { inspect } from 'node:util';
import { PromptError } from './errors.mjs';

function requireOption(condition) {
  if (!condition) throw new PromptError('options');
}

function optionsFor(options, prompting) {
  requireOption(options && typeof options === 'object' && !Array.isArray(options));
  const keys = ['application', 'service'];
  if (prompting) keys.push('allowToolkitFallback', 'mode', 'remember');
  requireOption(Object.keys(options).every((key) => keys.includes(key)));
  // Read own properties only. In particular a prototype must never opt a user into storage.
  const {
    application,
    service,
    mode = 'desktop',
    allowToolkitFallback = false,
    remember = false,
  } = Object.assign(Object.create(null), options);
  requireOption(
    typeof application === 'string' &&
      /^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,47}$/u.test(application) &&
      application.trim() === application,
  );
  // Require an ASCII hostname. A pasted URL, path, email or display label is not a service.
  requireOption(
    typeof service === 'string' &&
      service.length <= 96 &&
      /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(service),
  );
  requireOption(mode === 'desktop' || mode === 'terminal');
  requireOption(typeof remember === 'boolean' && typeof allowToolkitFallback === 'boolean');
  requireOption(!(mode === 'terminal' && allowToolkitFallback));
  return {
    id: { application, service: service.toLowerCase() },
    mode,
    allowToolkitFallback,
    remember,
  };
}

function copyFor({ application, service }, remember) {
  const intent = remember ? 'Verify and save in the OS keyring' : 'Sign in';
  const title = 'Sign in to ' + service;
  const fullTitle = title + ' for ' + application;
  return {
    application,
    service,
    title: fullTitle.length <= 128 ? fullTitle : title,
    message: application + ' requests your ' + service + ' credentials. ' + intent + '.',
    action: remember ? 'Verify and save' : 'Continue',
  };
}

function valid(pair) {
  const field = (s) =>
    typeof s === 'string' && s.length > 0 && s.length <= 1023 && !/[\p{Cc}\p{Cs}]/u.test(s);
  return (
    field(pair?.username) &&
    field(pair.password) &&
    pair.username.trim() !== '' &&
    !pair.username.includes('\\')
  );
}

async function storage(action) {
  try {
    return await action();
  } catch {
    throw new PromptError('storage');
  }
}

async function check(pair, verify, provider, save) {
  // Never pass the stored object itself to a verifier or return the verifier's payload.
  const input = { username: pair.username, password: pair.password };
  // Prevent accidental console.log(input). Verifiers must still protect the fields.
  Object.defineProperty(input, inspect.custom, { value: () => '[sign-in details]' });
  try {
    let ok;
    try {
      ok = await verify(input);
    } catch {
      throw new PromptError('verification');
    } finally {
      // The application may freeze the object. Never let cleanup hide the actual result.
      try {
        input.username = input.password = '';
      } catch {}
    }
    if (typeof ok !== 'boolean') throw new PromptError('verification');
    if (ok && save) await storage(() => save(pair));
    return { status: ok ? 'accepted' : 'rejected', provider };
  } finally {
    // Drop our references promptly. JS strings cannot be reliably erased.
    pair.username = pair.password = '';
  }
}

// Private injection point for offline tests. Only the configured client is exported.
export function createClient({ resolveUI, openStore }) {
  let busy = false;
  async function exclusive(action) {
    if (busy) throw new PromptError('busy');
    busy = true;
    try {
      return await action();
    } catch (error) {
      if (error instanceof PromptError) throw new PromptError(error.code);
      throw new PromptError('failed');
    } finally {
      busy = false;
    }
  }

  function promptCredentials(options, verify) {
    return exclusive(async () => {
      requireOption(typeof verify === 'function');
      const { id, mode, allowToolkitFallback, remember } = optionsFor(options, true);
      const ui = await resolveUI({ mode, allowToolkitFallback });
      const store = remember ? await storage(() => openStore(id)) : null;
      let pair;
      try {
        pair = await ui.ask(copyFor(id, remember));
      } catch (error) {
        if (error instanceof PromptError && error.code === 'cancelled')
          return { status: 'cancelled', provider: ui.provider };
        throw error;
      }
      if (!valid(pair)) throw new PromptError('input');
      return check(pair, verify, ui.provider, remember ? (value) => store.set(value) : null);
    });
  }

  function verifySaved(options, verify) {
    return exclusive(async () => {
      requireOption(typeof verify === 'function');
      const { id } = optionsFor(options, false);
      const pair = await storage(async () => (await openStore(id)).get());
      if (pair === null) return { status: 'missing', provider: 'keyring' };
      if (!valid(pair)) throw new PromptError('storage');
      return check(pair, verify, 'keyring');
    });
  }

  function forgetSaved(options) {
    return exclusive(() => {
      const { id } = optionsFor(options, false);
      return storage(async () => (await openStore(id)).delete());
    });
  }

  return { promptCredentials, verifySaved, forgetSaved };
}
