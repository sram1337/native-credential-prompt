# native-credential-prompt

Open a service sign-in dialog from a Node.js CLI. The package selects the desktop provider, passes the submitted username and password to your verifier, and returns only the outcome. No network client, credential logging, or storage by default.

Use this for a service that supports username and password sign-in. Prefer the service’s browser authorization flow when available. Only prompt in response to a user action.

## Install

```sh
npm install native-credential-prompt
```

ES modules with TypeScript declarations. Requires Node.js 22.16+ and a supported desktop or interactive terminal. Keep npm’s optional platform binaries enabled.

## Sign in

```js
import { promptCredentials } from 'native-credential-prompt';

export async function connect(client) {
  return promptCredentials(
    { application: 'Example CLI', service: 'accounts.example.org' },
    async ({ username, password }) => {
      // Your trusted client handles sign-in and retains its own session.
      const session = await client.signIn(username, password);
      return session.authenticated === true;
    }
  );
}
```

A successful call on Windows returns `{ status: 'accepted', provider: 'windows' }`. If the user closes the dialog, the result is `cancelled` and the verifier never runs. Returning `false` means `rejected`. Throwing an exception or returning anything other than a boolean produces a sanitized `verification` error. The package never retries.

## Desktop selection

| Provider | Interface |
| --- | --- |
| `windows` | Windows Security, generic application credentials |
| `macos` | Core Foundation user notification with a secure password field and a three-minute timeout |
| `gnome` | GTK username field followed by the GNOME system password prompt |
| `kde` | KDE KPasswordDialog, requires an [optional local build](LINUX.md#optional-kde-build) |
| `gtk` | Application-hosted GTK 3 dialog on Linux, only with `allowToolkitFallback: true` |
| `terminal` | Masked username and password on an interactive TTY, only with `mode: 'terminal'` |

Desktop mode is the default. The Linux adapter checks the desktop and available libraries before asking for input. See [Linux requirements](LINUX.md). There is no automatic switch to the terminal or retry after cancellation. A terminal prompt refuses pipes, requires an unused stdin and interactive stderr, and displays one asterisk per character.

[View the GNOME, KDE and GTK dialogs](https://github.com/sram1337/native-credential-prompt/blob/main/docs/linux-dialogs.png) from a synthetic sign-in on Debian.

Call from the main thread of a standalone CLI. The API returns a promise, but a native dialog blocks the Node event loop while open. Run one operation at a time. The library rejects overlapping operations within the same module instance.

## Remember a verified login

```sh
npm install @napi-rs/keyring
```

Ask the user whether to remember the account **before** setting `remember: true`. With that option the prompt describes storage. Only an explicit `true` from your verifier permits a write. Cancellation, rejection, and verification errors leave the existing entry alone.

```js
import { promptCredentials, verifySaved, forgetSaved } from 'native-credential-prompt';

const id = { application: 'Example CLI', service: 'accounts.example.org' };

export function connectAndRemember(verify) {
  return promptCredentials({ ...id, remember: true }, verify);
}

export function reconnect(verify) {
  return verifySaved(id, verify);
}

export function removeLocalLogin() {
  return forgetSaved(id);
}
```

- `verifySaved` invokes your verifier with the saved credentials without opening the sign-in form. It returns `accepted`, `rejected`, or `missing` with provider `keyring`. The OS may ask to unlock the store.
- `forgetSaved` deletes the local entry and returns whether it existed. This does not revoke a server session.
- Each application name and lowercase service hostname pair has one entry. A verified replacement overwrites it. The optional binding uses Windows Credential Manager, macOS Keychain or Linux Secret Service. There is no plaintext file fallback.

## Integration boundaries

Use fixed, trusted application and service names. The application name is 1–48 ASCII characters, starts with a letter or digit, and allows spaces, dots, underscores and hyphens. The service must be a bare ASCII DNS hostname with a dot, up to 96 characters. Use a username or email, never a domain-qualified OS account. Each field is limited to 1,023 UTF-16 units. Individual providers and stores may impose smaller limits.

The application supplies the labels **and receives the credentials in memory**. The OS does not verify the application’s relationship to the service. Keyring names separate entries but do not isolate programs running as the same user. Keep verification inside a trusted process. Do not log the input, forward it to a model or serialize it into diagnostics. JavaScript strings cannot be reliably wiped.

Catch `PromptError` and use its `code`. Invalid options produce `options`, unsupported sessions produce `unavailable`, and invalid fields produce `input`. Other codes are `busy`, `failed`, `verification`, and `storage`. A failed storage operation can follow a successful sign-in. Check the application’s session before trying again.

## Development

```sh
npm ci --include=optional --ignore-scripts
npm test
npm run test:types
npm pack --dry-run
```

Default tests use synthetic inputs without displaying dialogs, accessing saved logins or contacting accounts. [Linux graphical tests](LINUX.md#testing) run separately in an isolated virtual display.

## License

[MIT](LICENSE)
