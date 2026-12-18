import { StringDecoder } from 'node:string_decoder';
import { PromptError } from './errors.mjs';

export function terminalUI() {
  return makeTerminalUI(process.stdin, process.stderr);
}

// Internal seam for synthetic TTY tests. The public API never accepts streams.
export function makeTerminalUI(input, output) {
  return {
    provider: 'terminal',
    async ask({ title, message }) {
      if (
        !input.isTTY ||
        !output.isTTY ||
        typeof input.setRawMode !== 'function' ||
        input.isRaw ||
        input.readableEnded ||
        input.destroyed ||
        output.destroyed ||
        input.listenerCount('data') ||
        input.listenerCount('readable')
      )
        throw new PromptError('unavailable');
      const decoder = new StringDecoder('utf8');
      const field = [];
      let username,
        units = 0;
      const flowing = input.readableFlowing;
      try {
        input.setRawMode(true);
        // Some TTY implementations signal failure with an event instead of throwing.
        if (input.isRaw !== true) throw new PromptError('unavailable');
        return await new Promise((resolve, reject) => {
          let finished = false;
          function finish(code, pair) {
            if (finished) return;
            finished = true;
            input.off('data', read);
            input.off('error', fail);
            input.off('end', cancel);
            input.off('close', cancel);
            output.off('error', fail);
            output.off('close', fail);
            if (code !== 'failed' && output.writable && !output.destroyed) {
              try {
                output.write('\n');
              } catch {
                code = 'failed';
              }
            }
            if (code) reject(new PromptError(code));
            else resolve(pair);
          }
          function fail() {
            finish('failed');
          }
          function cancel() {
            finish('cancelled');
          }
          function read(chunk) {
            try {
              const text = decoder.write(chunk);
              if (/[\x03\x04]/u.test(text)) return cancel();
              const chars = Array.from(text);
              for (const [idx, c] of chars.entries()) {
                if (c === '\r' || c === '\n') {
                  if (!field.length || idx !== chars.length - 1) return finish('input');
                  if (username !== undefined)
                    return finish(null, { username, password: field.join('') });
                  username = field.join('').trim();
                  if (!username || username.includes('\\')) return finish('input');
                  field.fill('');
                  field.length = units = 0;
                  output.write('\nPassword (masked)> ');
                } else if (c === '\b' || c === '\x7f') {
                  if (field.length) {
                    units -= field.pop().length;
                    output.write('\b \b');
                  }
                } else {
                  if (/[\p{Cc}\p{Cs}]/u.test(c) || units + c.length > 1023) return finish('input');
                  units += c.length;
                  field.push(c);
                  output.write('*');
                }
              }
            } catch {
              fail();
            }
          }
          input.once('error', fail);
          input.once('end', cancel);
          input.once('close', cancel);
          output.once('error', fail);
          output.once('close', fail);
          try {
            output.write(title + '\n' + message + '\nUsername (masked)> ');
            input.on('data', read);
            input.resume();
          } catch {
            fail();
          }
        });
      } catch (error) {
        throw error instanceof PromptError ? error : new PromptError('failed');
      } finally {
        field.fill('');
        username = undefined;
        try {
          input.setRawMode(false);
          if (flowing !== true) input.pause();
          if (input.isRaw) throw new PromptError('failed');
        } catch {
          throw new PromptError('failed');
        }
      }
    },
  };
}
