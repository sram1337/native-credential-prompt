import { createHash } from 'node:crypto';

// One replaceable account per application/service. No enumeration or caller-provided key names.
export async function openStore({ application, service }) {
  const { Entry } = await import('@napi-rs/keyring');
  const id = createHash('sha256')
    .update(JSON.stringify([application, service]))
    .digest('hex');
  const entry = new Entry('native-credential-prompt.v1.' + id, 'default', {
    linux: { store: 'secret-service' },
  });
  return {
    set({ username, password }) {
      entry.setPassword(JSON.stringify({ username, password }));
    },
    get() {
      const record = entry.getPassword();
      if (record === null) return null;
      const { username, password } = JSON.parse(record);
      return { username, password };
    },
    delete() {
      return entry.deleteCredential();
    },
  };
}
