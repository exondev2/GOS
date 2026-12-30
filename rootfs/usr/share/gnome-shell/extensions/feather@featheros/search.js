// Soft-glass quick search popup anchored above the dock.
// Searches apps, files (on-demand without any indexing daemon), calculator expressions, and system actions.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {calculate} from './calc.js';
import {DOCK_H, MARGIN, isDark, spawn, vbox, blurEffect} from './util.js';

const SYSTEM_ACTIONS = [
    {name: 'Shut down', sub: 'Power off this computer', icon: 'system-shutdown-symbolic', keywords: 'power off shutdown turn off', run: () => spawn(['systemctl', 'poweroff'])},
    {name: 'Restart', sub: 'Reboot this computer', icon: 'system-reboot-symbolic', keywords: 'reboot restart', run: () => spawn(['systemctl', 'reboot'])},
    {name: 'Sleep', sub: 'Suspend this computer', icon: 'weather-clear-night-symbolic', keywords: 'suspend sleep standby', run: () => spawn(['systemctl', 'suspend'])},
    {name: 'Log out', sub: 'End the current session', icon: 'system-log-out-symbolic', keywords: 'logout sign out session', run: () => spawn(['gnome-session-quit', '--logout', '--no-prompt'])},
    {name: 'Lock screen', sub: 'Lock the desktop', icon: 'system-lock-screen-symbolic', keywords: 'lock screen security', run: () => Main.screenShield?.lock?.(true)},
    {name: 'Plume Store', sub: 'Browse, install and manage apps', icon: 'system-software-install-symbolic', keywords: 'store apps install plume webapp', run: () => spawn(['plume-store'])},
    {name: 'Settings', sub: 'System preferences', icon: 'preferences-system-symbolic', keywords: 'settings control panel preferences', run: () => spawn(['gnome-control-center'])},
    {name: 'Appearance & Dock', sub: 'Dock style, blur, wallpaper, tiling', icon: 'preferences-desktop-appearance-symbolic', keywords: 'appearance theme dock blur wallpaper islands shrink', run: () => spawn(['feather-appearance'])},
    {name: 'Files', sub: 'Open file manager', icon: 'system-file-manager-symbolic', keywords: 'files folder explorer manager', run: () => spawn(['nautilus', '--new-window'])},
    {name: 'Terminal', sub: 'Open command prompt', icon: 'utilities-terminal-symbolic', keywords: 'terminal shell console cmd', run: () => spawn(['ptyxis', '--new-window'])},
    {name: 'Task Manager', sub: 'View running apps and memory', icon: 'utilities-system-monitor-symbolic', keywords: 'task manager cpu ram memory process', run: () => spawn(['feather-taskman'])},
    {name: 'Screenshot', sub: 'Capture screen or region', icon: 'camera-photo-symbolic', keywords: 'screenshot capture snip screen', run: () => Main.screenshotUI.open().catch(logError)},
    {name: 'Toggle Dark Mode', sub: 'Switch between light and dark look', icon: 'weather-clear-night-symbolic', keywords: 'dark light mode theme', run: () => {
        const s = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        const dark = s.get_string('color-scheme') === 'prefer-dark';
        s.set_string('color-scheme', dark ? 'default' : 'prefer-dark');
    }},
    {name: 'Toggle Night Light', sub: 'Warm screen colors at night', icon: 'display-brightness-symbolic', keywords: 'night light warm blue filter', run: () => {
        const s = new Gio.Settings({schema_id: 'org.gnome.settings-daemon.plugins.color'});
        s.set_boolean('night-light-enabled', !s.get_boolean('night-light-enabled'));
    }},
    {name: 'Toggle Do Not Disturb', sub: 'Mute notification banners', icon: 'notifications-disabled-symbolic', keywords: 'dnd quiet notifications mute', run: () => {
        const s = new Gio.Settings({schema_id: 'org.gnome.desktop.notifications'});
        s.set_boolean('show-banners', !s.get_boolean('show-banners'));
    }},
    {name: 'Toggle Auto-Tile', sub: 'Automatically arrange windows in a grid', icon: 'view-grid-symbolic', keywords: 'tile tiling auto grid layout split', run: (_ext) => {
        const s = _ext.getSettings();
        s.set_boolean('tiling-enabled', !s.get_boolean('tiling-enabled'));
    }},
    {name: 'Emoji & GIF Picker', sub: 'Open emoji and GIF window', icon: 'face-smile-symbolic', keywords: 'emoji gif sticker smiley', run: (_ext) => _ext.emoji?.toggle()},
    {name: 'Empty Trash', sub: 'Permanently delete trashed files', icon: 'user-trash-symbolic', keywords: 'trash empty delete clean', run: () => spawn(['gio', 'trash', '--empty'])},
];

export class DockSearch {
    constructor(extension) {
        this._ext = extension;
        this._settings = extension.getSettings();
        this._iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._appSystem = Shell.AppSystem.get_default();
        this._layer = null;
        this._grab = null;
        this._fileProc = null;
        this._fileTimeout = 0;
        this._fileResults = [];
        this._rows = [];
    }

    get isOpen() {
        return this._layer !== null;
    }

    toggle() {
        if (this._layer)
            this.close();
        else
            this.open();
    }

    open() {
        this.close();
        this._ext.launcher?.close();
        this._ext.emoji?.close();

        const m = Main.layoutManager.primaryMonitor;
        if (!m)
            return;
        const dark = isDark(this._iface);
        const layer = new St.Widget({reactive: true, x: m.x, y: m.y, width: m.width, height: m.height});
        const card = vbox({style_class: 'feather-search-popup', reactive: true});
        if (dark)
            card.add_style_class_name('feather-dark');
        if (this._settings.get_boolean('frosted-glass') &&
            (global.backend.is_rendering_hardware_accelerated?.() ?? true))
            card.add_effect(blurEffect(36));

        this._entry = new St.Entry({
            style_class: 'feather-search-popup-entry',
            hint_text: 'Search apps, files, calculations, or actions…',
            can_focus: true,
            x_expand: true,
        });
        card.add_child(this._entry);

        this._results = vbox({style_class: 'feather-clip-list', x_expand: true});
        const scroll = new St.ScrollView({style: 'max-height: 360px;', x_expand: true});
        scroll.set_child(this._results);
        card.add_child(scroll);

        layer.add_child(card);
        Main.layoutManager.addTopChrome(layer);

        const cardW = 560;
        const cardH = 440;
        const x = Math.max(12, Math.round((m.width - cardW) / 2));
        const y = Math.max(16, m.height - DOCK_H - 2 * MARGIN - cardH - 8);
        card.set_position(x, y);
        card.set_width(cardW);

        this._grab = Main.pushModal(layer, {actionMode: Shell.ActionMode.POPUP});
        layer.connect('button-press-event', (_a, event) => {
            const [px, py] = event.get_coords();
            const [cx, cy] = card.get_transformed_position();
            const [cw, ch] = card.get_transformed_size();
            if (px < cx || py < cy || px > cx + cw || py > cy + ch)
                this.close();
            return Clutter.EVENT_STOP;
        });
        layer.connect('key-press-event', (_a, event) => {
            if (event.get_key_symbol() === Clutter.KEY_Escape) {
                this.close();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        this._entry.clutter_text.connect('text-changed', () => this._onChanged());
        this._entry.clutter_text.connect('activate', () => {
            if (this._rows[0])
                this._rows[0]();
        });

        this._layer = layer;
        this._card = card;
        this._render('');
        this._entry.grab_key_focus();

        card.opacity = 0;
        card.translation_y = 18;
        card.ease({opacity: 255, translation_y: 0, duration: 150, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }

    _onChanged() {
        const q = this._entry.get_text().trim();
        this._fileResults = [];
        if (this._fileTimeout) {
            GLib.source_remove(this._fileTimeout);
            this._fileTimeout = 0;
        }
        this._cancelFiles();
        this._render(q);
        if (q.length >= 2) {
            this._fileTimeout = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 180, () => {
                this._fileTimeout = 0;
                this._searchFiles(q);
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    _cancelFiles() {
        if (this._fileProc) {
            try {
                this._fileProc.force_exit();
            } catch {
                // ignore
            }
            this._fileProc = null;
        }
    }

    _searchFiles(query) {
        const home = GLib.get_home_dir();
        const dirs = ['Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Videos']
            .map(d => GLib.build_filenamev([home, d]))
            .filter(p => GLib.file_test(p, GLib.FileTest.IS_DIR));
        if (!dirs.length)
            return;
        const argv = ['find', ...dirs, '-maxdepth', '4', '-not', '-path', '*/.*', '-iname', `*${query}*`];
        try {
            const proc = Gio.Subprocess.new(argv,
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
            this._fileProc = proc;
            proc.communicate_utf8_async(null, null, (p, res) => {
                try {
                    const [, stdout] = p.communicate_utf8_finish(res);
                    if (this._fileProc !== proc || !this._layer)
                        return;
                    this._fileProc = null;
                    this._fileResults = (stdout || '')
                        .split('\n')
                        .map(s => s.trim())
                        .filter(Boolean)
                        .slice(0, 8);
                    this._render(this._entry.get_text().trim());
                } catch {
                    // cancelled
                }
            });
        } catch {
            // find unavailable
        }
    }

    _addSection(title) {
        this._results.add_child(new St.Label({
            text: title,
            style_class: 'feather-search-section-title',
        }));
    }

    _addRow(iconActor, title, subtitle, action) {
        const inner = new St.BoxLayout({style_class: 'feather-search-row-box', x_expand: true});
        iconActor.y_align = Clutter.ActorAlign.CENTER;
        inner.add_child(iconActor);
        const textBox = vbox({x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        textBox.add_child(new St.Label({text: title}));
        if (subtitle)
            textBox.add_child(new St.Label({text: subtitle, style_class: 'feather-search-row-sub'}));
        inner.add_child(textBox);
        const btn = new St.Button({
            style_class: 'feather-search-row',
            child: inner,
            can_focus: true,
            x_expand: true,
        });
        btn.connect('clicked', () => action());
        this._results.add_child(btn);
        this._rows.push(action);
    }

    _render(raw) {
        this._results.destroy_all_children();
        this._rows = [];
        const q = raw.toLowerCase();

        // 1. Calculator
        const answer = calculate(q);
        if (answer !== null) {
            this._addSection('CALCULATOR');
            this._addRow(
                new St.Icon({icon_name: 'accessories-calculator-symbolic', icon_size: 22}),
                `= ${answer}`,
                'Press Enter or click to copy result',
                () => {
                    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, String(answer));
                    this.close();
                });
        }

        // 2. Apps
        const apps = this._appSystem.get_installed()
            .filter(info => info.should_show())
            .map(info => this._appSystem.lookup_app(info.get_id()))
            .filter(app => app)
            .filter(app => {
                if (!q)
                    return true;
                const info = app.get_app_info();
                const hay = [app.get_name(), app.get_id(), info?.get_description?.() ?? '',
                    ...(info?.get_keywords?.() ?? [])].join(' ').toLowerCase();
                return hay.includes(q);
            })
            .sort((a, b) => {
                if (!q)
                    return a.get_name().localeCompare(b.get_name());
                const as = a.get_name().toLowerCase().startsWith(q) ? 0 : 1;
                const bs = b.get_name().toLowerCase().startsWith(q) ? 0 : 1;
                return as - bs || a.get_name().localeCompare(b.get_name());
            })
            .slice(0, q ? 6 : 5);

        if (apps.length) {
            this._addSection(q ? 'APPS' : 'SUGGESTED APPS');
            for (const app of apps) {
                this._addRow(
                    app.create_icon_texture(24),
                    app.get_name(),
                    app.get_description?.() || 'Application',
                    () => {
                        this.close();
                        app.activate();
                    });
            }
        }

        // 3. System Actions
        const actions = SYSTEM_ACTIONS.filter(a =>
            !q || `${a.name} ${a.sub} ${a.keywords}`.toLowerCase().includes(q)
        ).slice(0, q ? 6 : 5);

        if (actions.length) {
            this._addSection('SYSTEM ACTIONS');
            for (const act of actions) {
                this._addRow(
                    new St.Icon({icon_name: act.icon, icon_size: 20}),
                    act.name,
                    act.sub,
                    () => {
                        this.close();
                        act.run(this._ext);
                    });
            }
        }

        // 4. Files
        if (this._fileResults.length) {
            this._addSection('FILES');
            for (const path of this._fileResults) {
                const name = GLib.path_get_basename(path);
                const dir = GLib.path_get_dirname(path).replace(GLib.get_home_dir(), '~');
                const file = Gio.File.new_for_path(path);
                this._addRow(
                    new St.Icon({icon_name: GLib.file_test(path, GLib.FileTest.IS_DIR) ? 'folder-symbolic' : 'text-x-generic-symbolic', icon_size: 20}),
                    name,
                    dir,
                    () => {
                        this.close();
                        try {
                            Gio.AppInfo.launch_default_for_uri(file.get_uri(), global.create_app_launch_context(0, -1));
                        } catch (e) {
                            Main.notifyError('Could not open file', e.message);
                        }
                    });
            }
        }

        if (!this._rows.length) {
            this._results.add_child(new St.Label({
                text: `No results found for “${raw}”`,
                style_class: 'feather-search-row-sub',
                style: 'padding: 16px 8px;',
            }));
        }
    }

    close() {
        if (this._fileTimeout) {
            GLib.source_remove(this._fileTimeout);
            this._fileTimeout = 0;
        }
        this._cancelFiles();
        if (!this._layer)
            return;
        const layer = this._layer;
        this._layer = null;
        this._card = null;
        this._entry = null;
        this._results = null;
        this._rows = [];
        Main.popModal(this._grab);
        this._grab = null;
        layer.destroy();
    }

    destroy() {
        this.close();
    }
}
