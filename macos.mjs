import { createRequire } from 'node:module';
import { PromptError } from './errors.mjs';

const secureSecondField = 1 << (16 + 1); // CFUserNotificationSecureTextField(1)
const flags = 3 | secureSecondField; // kCFUserNotificationPlainAlertLevel
const timeout = 180;
const maxUnits = 1023;

export function macosUI() {
  try {
    return makeUI(bindMacOS());
  } catch {
    throw new PromptError('unavailable');
  }
}

// Bind without dispatching any UI. CFUserNotificationCreate itself displays the dialog.
export function bindMacOS() {
  if (process.platform !== 'darwin') throw new PromptError('unavailable');
  const ffi = createRequire(import.meta.url)('koffi');
  const cf = ffi.load('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation');
  const range = ffi.struct({ location: 'long', length: 'long' });
  const createString = cf.func('void *CFStringCreateWithCString(void *, const char *, uint32_t)');
  const lengthOf = cf.func('long CFStringGetLength(void *)');
  const copyChars = cf.func('CFStringGetCharacters', 'void', ['void *', range, 'void *']);
  const array = cf.func('void *CFArrayCreate(void *, void **, long, void *)');
  const dictionary = cf.func(
    'void *CFDictionaryCreate(void *, void **, void **, long, void *, void *)',
  );
  const ac = cf.symbol('kCFTypeArrayCallBacks');
  const kc = cf.symbol('kCFTypeDictionaryKeyCallBacks');
  const vc = cf.symbol('kCFTypeDictionaryValueCallBacks');
  function key(name) {
    const ptr = ffi.decode(cf.symbol('kCFUserNotification' + name + 'Key'), 'void *');
    if (!ptr) throw new PromptError('unavailable');
    return ptr;
  }
  const keys = [
    'AlertHeader',
    'AlertMessage',
    'DefaultButtonTitle',
    'AlternateButtonTitle',
    'TextFieldTitles',
  ].map(key);
  const responseKey = key('TextFieldValues');
  return {
    release: cf.func('void CFRelease(void *)'),
    string: (text) => createString(null, text, 0x08000100), // kCFStringEncodingUTF8
    array: (items) => array(null, items, items.length, ac),
    dictionary: (items) => dictionary(null, keys, items, keys.length, kc, vc),
    create: cf.func(
      'void *CFUserNotificationCreate(void *, double, unsigned long, _Out_ int32_t *, void *)',
    ),
    receive: cf.func(
      'int32_t CFUserNotificationReceiveResponse(void *, double, _Out_ unsigned long *)',
    ),
    cancel: cf.func('int32_t CFUserNotificationCancel(void *)'),
    response: cf.func('void *CFUserNotificationGetResponseValue(void *, void *, long)'),
    responseKey,
    read(ref) {
      if (!ref) throw new PromptError('input');
      const length = Number(lengthOf(ref));
      if (!Number.isSafeInteger(length) || length < 1 || length > maxUnits)
        throw new PromptError('input');
      const chars = Buffer.alloc(length * 2);
      try {
        copyChars(ref, { location: 0, length }, chars);
        return chars.toString('utf16le');
      } finally {
        chars.fill(0);
      }
    },
  };
}

// The package entry point generates the service and application copy.
// Notification creation and receipt are synchronous on the calling thread.
export function makeUI(native) {
  return {
    provider: 'macos',
    async ask({ title, message, service, application, action } = {}) {
      if (
        ![title, message, service, application].every(
          (x) => typeof x === 'string' && x.trim() && !x.includes('\0'),
        ) ||
        !['Continue', 'Verify and save'].includes(action)
      )
        throw new PromptError('input');
      const owned = [];
      const keep = (ref) => {
        if (!ref) throw new PromptError('failed');
        owned.push(ref);
        return ref;
      };
      const str = (text) => keep(native.string(text));
      let pending;
      try {
        const labels = keep(
          native.array([str('Username or email for ' + service), str('Password')]),
        );
        const settings = keep(
          native.dictionary([str(title), str(message), str(action), str('Cancel'), labels]),
        );
        const error = [0],
          result = [3];
        pending = keep(native.create(null, timeout, flags, error, settings));
        if (error[0] !== 0 || native.receive(pending, timeout + 5, result) !== 0)
          throw new PromptError('failed');
        const notice = pending;
        pending = null;
        if ((Number(result[0]) & 3) !== 0) throw new PromptError('cancelled');
        // GetResponseValue returns borrowed strings valid until the notification is released.
        const read = (index) => native.read(native.response(notice, native.responseKey, index));
        const user = read(0);
        const password = read(1);
        if (
          typeof user !== 'string' ||
          typeof password !== 'string' ||
          !user.trim() ||
          !password ||
          user.length > maxUnits ||
          password.length > maxUnits ||
          /[\x00-\x1f\x7f]/u.test(user + password)
        )
          throw new PromptError('input');
        return { username: user.trim(), password };
      } catch (error) {
        throw error instanceof PromptError ? error : new PromptError('failed');
      } finally {
        if (pending) {
          try {
            native.cancel(pending);
          } catch {}
        }
        let failed = false;
        for (const ref of owned.reverse()) {
          try {
            native.release(ref);
          } catch {
            failed = true;
          }
        }
        if (failed) throw new PromptError('failed');
      }
    },
  };
}
