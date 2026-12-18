# Linux desktop prompts

Use the package from the main thread of a standalone Node process running in the user's graphical session. The native prompt blocks the Node event loop while open. The Linux adapter supplies input to the shared verification flow. Storage requires explicit opt-in and a working Secret Service provider.

The package selects a provider using `XDG_CURRENT_DESKTOP`.

| Provider | Dialog | Requirements |
| --- | --- | --- |
| `gnome` | GTK username step followed by the [GNOME system password prompt](https://gnome.pages.gitlab.gnome.org/gcr/gcr-4/type_func.SystemPrompt.open.html) | GTK 3, GCR and a working system prompter on the user's D-Bus session. Debian 12 packages include `libgtk-3-0` and `gcr`. |
| `kde` | KDE Frameworks KPasswordDialog hosted by the application | Optional adapter built locally, plus a working Qt platform plugin for the graphical session. |
| `gtk` | A single application dialog labelled “GTK dialog” | GTK 3 and explicit `allowToolkitFallback: true`. |

The default is to report `unavailable` if there is no supported provider. The caller may permit GTK before the prompt starts. Once a prompt has started, cancellation or a failure ends the request. This includes a busy or unavailable GNOME system prompter after the username step. There is no terminal fallback.

The host package supplies validated application and service names and generates the title, message and action. Never use untrusted text for these labels. Email usernames are accepted. Domain logons containing a backslash are unsupported. JavaScript strings cannot be reliably erased.

## Optional KDE build

Install CMake, Make, a C++17 compiler and KDE Frameworks WidgetsAddons development files for KF5 (5.63+) or KF6. On Debian 12 use `cmake make g++ libkf5widgetsaddons-dev`. Run these commands in a trusted, user-owned installation directory containing `linux.mjs`.

```sh
cmake -S kde -B kde/build
cmake --build kde/build
```

The loader uses the local `kde/build/ncp-kde.so` on Plasma. Rebuild it after replacing the package or upgrading Qt or KDE. Keep build products out of distribution archives. The adapter creates its own QApplication and should only be used from a standalone Node process. An invalid display or broken Qt platform plugin can terminate the process during Qt initialization.

## Testing

`node --test linux.test.mjs` runs the simulated cases. The optional real-dialog check is for a disposable Linux container only. Do not connect the container to the host display or session bus. Install Node 24, Koffi, the runtime and build packages above, and `xvfb xauth xdotool dbus-x11 fonts-dejavu-core`. Build the KDE adapter and run `sh xvfb.sh`.

The graphical check drives synthetic submit, cancel and second submit actions on new Xvfb displays and private D-Bus sessions. It checks the selected providers under GNOME, KDE and Xfce settings, including refusal of GTK without opt-in. It does not run full desktop shells, test Wayland or access accounts.
