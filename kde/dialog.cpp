#include <KPasswordDialog>
#include <QApplication>
#include <QByteArray>
#include <QDialogButtonBox>
#include <QPushButton>
#include <cstring>

// Called synchronously on the Node CLI main thread. No subprocess or stdout.
extern "C" int ncp_dialog(const char *title, const char *detail, const char *action,
                          char *user,
                            char *password, size_t capacity) noexcept {
    try {
        if (QCoreApplication::instance()) return -1;
        int argc = 1;
        char name[] = "native-credential-prompt";
        char *argv[] = {name, nullptr};
        QApplication app(argc, argv);
        KPasswordDialog dialog(nullptr, KPasswordDialog::ShowUsernameLine);
        dialog.setWindowTitle(QString::fromUtf8(title));
        dialog.setPrompt(QString::fromUtf8(detail));
        dialog.setRevealPasswordAvailable(false);
        auto *buttons = dialog.findChild<QDialogButtonBox *>();
        if (!buttons || !buttons->button(QDialogButtonBox::Ok)) return -1;
        buttons->button(QDialogButtonBox::Ok)->setText(QString::fromUtf8(action));
        if (dialog.exec() != QDialog::Accepted) return 0;
        QByteArray u = dialog.username().toUtf8();
        QByteArray p = dialog.password().toUtf8();
        const bool valid = size_t(u.size()) < capacity && size_t(p.size()) < capacity
            && !u.contains('\0') && !p.contains('\0');
        if (valid) {
            std::memcpy(user, u.constData(), u.size()+1);
            std::memcpy(password, p.constData(), p.size()+1);
        }
        u.fill(0);
        p.fill(0);
        return valid ? 1 : 2;
    } catch (...) { return -1; }
}
