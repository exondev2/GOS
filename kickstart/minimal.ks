# Minimal edition: English only, a handful of fonts.
%packages @PKG_OPTIONS@
google-noto-sans-vf-fonts
google-noto-sans-mono-vf-fonts
google-noto-color-emoji-fonts
glibc-langpack-en
%end

%post --erroronfail
# English only, so no input method service (keyboard layouts still work); it holds a lot of memory.
# Masking is not enough: GNOME Shell only asks whether the unit is loaded and otherwise starts IBus
# itself. So give it a unit that does nothing, and load it together with the shell.
mkdir -p /etc/systemd/user/org.gnome.Shell@user.service.d
cat > /etc/systemd/user/org.freedesktop.IBus.session.GNOME.service <<'UNIT'
[Unit]
Description=Input method service (switched off in Feather OS Minimal)

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/usr/bin/true
UNIT
printf '[Unit]\nWants=org.freedesktop.IBus.session.GNOME.service\n' \
    > /etc/systemd/user/org.gnome.Shell@user.service.d/featheros-ibus.conf

# more background services the small edition does without: online accounts, the calendar and contacts
# servers behind them, and event sounds
for unit in evolution-source-registry.service evolution-calendar-factory.service \
            evolution-addressbook-factory.service goa-daemon.service org.gnome.SettingsDaemon.Sound.service; do
    ln -sf /dev/null "/etc/systemd/user/$unit"
done
# network logins (company accounts) and firmware updates
systemctl mask sssd.service sssd-kcm.socket sssd-kcm.service fwupd.service fwupd-refresh.timer
systemctl disable avahi-daemon.service cups.service 2>/dev/null || true

# online accounts is started over D-Bus, past the masked unit: point it at nothing
mkdir -p /usr/local/share/dbus-1/services
printf '[D-BUS Service]\nName=org.gnome.OnlineAccounts\nExec=/usr/bin/false\n' \
    > /usr/local/share/dbus-1/services/org.gnome.OnlineAccounts.service

# VMware's desktop helper is an old-style X11 program: it alone keeps an X server and its window
# frame program running. Off in the small edition; copy and paste with the host goes with it.
for f in /etc/xdg/autostart/vmware-user*.desktop; do
    if [ -e "$f" ]; then echo 'Hidden=true' >> "$f"; fi
done

# squeeze memory that the idle desktop is not touching into compressed RAM
systemctl enable feather-trim.timer
# drop translations that packages shipped outside the RPM language filter
# English is installed on its own; rpm refuses (harmlessly) if a package still needs every locale
rpm -e glibc-all-langpacks || echo 'glibc-all-langpacks is still required, keeping it'
find /usr/share/locale -mindepth 1 -maxdepth 1 -type d ! -name 'en*' -exec rm -rf {} +
%end
