import { createRequire } from 'node:module';
import { join } from 'node:path';
import { PromptError } from './errors.mjs';

const CREDUIWIN_GENERIC = 1;
const ERROR_CANCELLED = 1223;

// Bind only the system libraries, with no alternate credential provider or terminal fallback.
export function windowsUI() {
  try {
    if (process.platform !== 'win32') throw new PromptError('unavailable');
    const ffi = createRequire(import.meta.url)('koffi');
    const system = join(process.env.SystemRoot, 'System32');
    const cred = ffi.load(join(system, 'credui.dll'));
    const info = ffi.struct({
      cbSize: 'uint32_t',
      hwndParent: 'void *',
      pszMessageText: 'str16',
      pszCaptionText: 'str16',
      hbmBanner: 'void *',
    });
    const show = cred.func('__stdcall', 'CredUIPromptForWindowsCredentialsW', 'uint32_t', [
      ffi.pointer(info),
      'uint32_t',
      ffi.inout(ffi.pointer('uint32_t')),
      'void *',
      'uint32_t',
      ffi.out(ffi.pointer('void *')),
      ffi.out(ffi.pointer('uint32_t')),
      'void *',
      'uint32_t',
    ]);
    const unpack = cred.func(
      'int32_t __stdcall CredUnPackAuthenticationBufferW(uint32_t flags, void *packed, uint32_t size, void *user, _Inout_ uint32_t *userLength, void *domain, _Inout_ uint32_t *domainLength, void *password, _Inout_ uint32_t *passwordLength)',
    );
    const wipe = ffi
      .load(join(system, 'kernel32.dll'))
      .func('void __stdcall RtlZeroMemory(void *buffer, size_t count)');
    const free = ffi
      .load(join(system, 'ole32.dll'))
      .func('void __stdcall CoTaskMemFree(void *buffer)');
    return makeWindowsUI({ size: ffi.sizeof(info), show, unpack, wipe, free });
  } catch {
    throw new PromptError('unavailable');
  }
}

function readField(buffer) {
  const end = buffer.indexOf('\0', 0, 'utf16le');
  if (end === -1) throw new PromptError('input');
  return buffer.toString('utf16le', 0, end);
}

// Internal binding seam for tests. Prompt text comes from the package's fixed templates.
export function makeWindowsUI(native) {
  return {
    provider: 'windows',
    async ask({ title, message }) {
      const packed = [null],
        length = [0];
      const user = Buffer.alloc(2048),
        domain = Buffer.alloc(2048),
        secret = Buffer.alloc(2048);
      try {
        const info = {
          cbSize: native.size,
          hwndParent: null,
          pszMessageText: message,
          pszCaptionText: title,
          hbmBanner: null,
        };
        const status = native.show(info, 0, [0], null, 0, packed, length, null, CREDUIWIN_GENERIC);
        if (status === ERROR_CANCELLED) throw new PromptError('cancelled');
        if (status !== 0 || !packed[0] || !length[0]) throw new PromptError('failed');
        if (!native.unpack(1, packed[0], length[0], user, [1024], domain, [1024], secret, [1024]))
          throw new PromptError('failed');
        const rawUser = readField(user);
        const username = rawUser.trim();
        const password = readField(secret);
        if (
          readField(domain) ||
          !username ||
          !password ||
          rawUser.includes('\\') ||
          /[\p{Cc}\p{Cs}]/u.test(rawUser + password)
        )
          throw new PromptError('input');
        return { username, password };
      } catch (error) {
        throw error instanceof PromptError ? error : new PromptError('failed');
      } finally {
        user.fill(0);
        domain.fill(0);
        secret.fill(0);
        if (packed[0]) {
          try {
            try {
              native.wipe(packed[0], length[0]);
            } finally {
              native.free(packed[0]);
            }
          } catch {
            throw new PromptError('failed');
          }
        }
      }
    },
  };
}
