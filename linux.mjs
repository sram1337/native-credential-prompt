import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { PromptError } from './errors.mjs';

const OK = -5,
  CANCEL = -6,
  DELETE_EVENT = -4,
  NONE = -1;
const PASSWORD = 8,
  NO_SPELLCHECK = 2;

function usernameFrom(user) {
  if (!user.trim() || /[\\\x00-\x1f\x7f]/u.test(user)) throw new PromptError('input');
  return user.trim();
}

function validate(user, password) {
  if (!password || /[\x00-\x1f\x7f]/u.test(password)) throw new PromptError('input');
  return { username: usernameFrom(user), password };
}

export function desktop(name = '') {
  const ids = name.toLowerCase().split(':');
  if (ids.includes('kde') || ids.includes('plasma')) return 'kde';
  if (ids.includes('gnome')) return 'gnome';
  return 'gtk';
}

// Select the provider before asking. No retry or terminal fallback on cancel.
export function linuxUI({ allowToolkitFallback = false } = {}) {
  try {
    if (process.platform !== 'linux' || !(process.env.DISPLAY || process.env.WAYLAND_DISPLAY))
      throw new PromptError('unavailable');
    const ffi = createRequire(import.meta.url)('koffi');
    const session = desktop(process.env.XDG_CURRENT_DESKTOP);
    const plugin = join(import.meta.dirname, 'kde', 'build', 'ncp-kde.so');
    if (session === 'kde' && existsSync(plugin)) {
      try {
        const show = ffi
          .load(plugin)
          .func('int ncp_dialog(const char *, const char *, const char *, void *, void *, size_t)');
        return kdeUI(show);
      } catch {
        if (allowToolkitFallback !== true) throw new PromptError('unavailable');
      }
    }
    let system;
    if (session === 'gnome') {
      for (const library of ['libgcr-4.so.4', 'libgcr-base-3.so.1']) {
        try {
          system = bindGcr(ffi.load(library));
          break;
        } catch {
          /* Try the next installed ABI. */
        }
      }
    }
    if (!system && allowToolkitFallback !== true) throw new PromptError('unavailable');
    const gtk = ffi.load('libgtk-3.so.0');
    const bind = (declaration) => gtk.func(declaration);
    return makeUI(
      {
        init: bind('int gtk_init_check(void *, void *)'),
        dialog: bind('void *gtk_dialog_new()'),
        title: bind('void gtk_window_set_title(void *, const char *)'),
        content: bind('void *gtk_dialog_get_content_area(void *)'),
        border: bind('void gtk_container_set_border_width(void *, unsigned int)'),
        spacing: bind('void gtk_box_set_spacing(void *, int)'),
        add: bind('void gtk_container_add(void *, void *)'),
        label: bind('void *gtk_label_new(const char *)'),
        wrap: bind('void gtk_label_set_line_wrap(void *, int)'),
        width: bind('void gtk_label_set_max_width_chars(void *, int)'),
        align: bind('void gtk_widget_set_halign(void *, int)'),
        entry: bind('void *gtk_entry_new()'),
        visible: bind('void gtk_entry_set_visibility(void *, int)'),
        purpose: bind('void gtk_entry_set_input_purpose(void *, int)'),
        hints: bind('void gtk_entry_set_input_hints(void *, int)'),
        activate: bind('void gtk_entry_set_activates_default(void *, int)'),
        get: bind('const char *gtk_entry_get_text(void *)'),
        set: bind('void gtk_entry_set_text(void *, const char *)'),
        button: bind('void *gtk_dialog_add_button(void *, const char *, int)'),
        defaultResponse: bind('void gtk_dialog_set_default_response(void *, int)'),
        show: bind('void gtk_widget_show_all(void *)'),
        focus: bind('void gtk_widget_grab_focus(void *)'),
        run: bind('int gtk_dialog_run(void *)'),
        destroy: bind('void gtk_widget_destroy(void *)'),
      },
      system,
    );
  } catch {
    throw new PromptError('unavailable');
  }
}

function bindGcr(lib) {
  return {
    open: lib.func('void *gcr_system_prompt_open(int, void *, void *)'),
    title: lib.func('void gcr_prompt_set_title(void *, const char *)'),
    message: lib.func('void gcr_prompt_set_message(void *, const char *)'),
    description: lib.func('void gcr_prompt_set_description(void *, const char *)'),
    action: lib.func('void gcr_prompt_set_continue_label(void *, const char *)'),
    run: lib.func('const char *gcr_prompt_password_run(void *, void *, _Out_ void **)'),
    close: lib.func('int gcr_system_prompt_close(void *, void *, void *)'),
    free: lib.func('void g_error_free(void *)'),
    unref: lib.func('void g_object_unref(void *)'),
  };
}

// GCR 3 can size the entire prompt to a long, unbroken hostname. Keep
// normal labels intact and bound long labels without omitting the action.
function wrapDescription(message) {
  const lines = [];
  let line = '';
  for (const word of message.split(' ')) {
    if (line && line.length + 1 + word.length > 54) {
      lines.push(line);
      line = '';
    }
    if (line) line += ' ';
    line += word;
    while (line.length > 54) {
      lines.push(line.slice(0, 54));
      line = line.slice(54);
    }
  }
  return [...lines, line].join('\n');
}

function systemPassword(gcr, { title, message, service, application, action }) {
  const prompt = gcr.open(10, null, null);
  if (!prompt) throw new PromptError('unavailable');
  const error = [null];
  try {
    const long = title.length > 64 || message.length > 108;
    gcr.title(prompt, long ? 'Sign in' : title);
    gcr.message(prompt, long ? 'Enter your password' : `${service} password for ${application}`);
    gcr.description(prompt, long ? wrapDescription(message) : message);
    gcr.action(prompt, action);
    const password = gcr.run(prompt, null, error);
    if (error[0]) throw new PromptError('failed');
    if (password === null) throw new PromptError('cancelled');
    return password;
  } finally {
    if (error[0]) gcr.free(error[0]);
    try {
      gcr.close(prompt, null, null);
    } finally {
      gcr.unref(prompt);
    }
  }
}

export function kdeUI(show) {
  return {
    provider: 'kde',
    async ask({ title, message, action }) {
      const user = Buffer.alloc(8192),
        password = Buffer.alloc(8192);
      try {
        const result = show(title, message, action, user, password, user.length);
        if (result === 0) throw new PromptError('cancelled');
        if (result === 2) throw new PromptError('input');
        if (result !== 1) throw new PromptError('failed');
        const read = (b) => b.toString('utf8', 0, b.indexOf(0));
        return validate(read(user), read(password));
      } catch (error) {
        throw error instanceof PromptError ? error : new PromptError('failed');
      } finally {
        user.fill(0);
        password.fill(0);
      }
    },
  };
}

export function makeUI(gtk, system) {
  return {
    provider: system ? 'gnome' : 'gtk',
    async ask(labels) {
      const { title, message, service, application, action } = labels;
      try {
        if (!gtk.init(null, null)) throw new PromptError('unavailable');
        const dialog = gtk.dialog();
        if (!dialog) throw new PromptError('unavailable');
        let username,
          secret,
          destroyed = false,
          user,
          password;
        try {
          gtk.title(dialog, title);
          const box = gtk.content(dialog);
          gtk.border(box, 16);
          gtk.spacing(box, 8);
          function label(text) {
            const widget = gtk.label(text);
            gtk.wrap(widget, 1);
            gtk.width(widget, 68);
            gtk.align(widget, 1); // GTK_ALIGN_START
            gtk.add(box, widget);
          }
          label(message);
          label(
            system
              ? `Next, enter your ${service} password in the GNOME system prompt.`
              : `GTK dialog for ${application}`,
          );
          label(`${service} username`);
          username = gtk.entry();
          gtk.add(box, username);
          gtk.hints(username, NO_SPELLCHECK);
          if (system) gtk.activate(username, 1);
          else {
            label(`${service} password`);
            secret = gtk.entry();
            gtk.add(box, secret);
            gtk.visible(secret, 0);
            gtk.purpose(secret, PASSWORD);
            gtk.hints(secret, NO_SPELLCHECK);
            gtk.activate(secret, 1);
          }
          gtk.button(dialog, 'Cancel', CANCEL);
          gtk.button(dialog, system ? 'Continue' : action, OK);
          gtk.defaultResponse(dialog, OK);
          gtk.show(dialog);
          gtk.focus(username);
          const response = gtk.run(dialog);
          // GTK_RESPONSE_NONE is returned if the window was already destroyed.
          destroyed = response === NONE;
          if (response === CANCEL || response === DELETE_EVENT) throw new PromptError('cancelled');
          if (response !== OK) throw new PromptError('failed');
          user = usernameFrom(gtk.get(username));
          if (secret) password = gtk.get(secret);
        } finally {
          // Clear the widgets before destroying them. JS strings cannot be zeroed.
          if (!destroyed) {
            try {
              if (secret) gtk.set(secret, '');
              if (username) gtk.set(username, '');
            } finally {
              gtk.destroy(dialog);
            }
          }
        }
        if (system) password = systemPassword(system, labels);
        return validate(user, password);
      } catch (error) {
        throw error instanceof PromptError ? error : new PromptError('failed');
      }
    },
  };
}
