import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import GioUnix from 'gi://GioUnix';
import Pango from 'gi://Pango';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {WIDGET_TYPES} from './widgets.js';
import {DOCK_H, MARGIN, BUTTONS, Popup, vbox, isDark, spawn} from './util.js';

const CELL_W = 100;
const CELL_H = 96;

/** Icons for ~/Desktop with file creation, drag-and-drop repositioning, and drop-into-folder. */
export class DesktopIcons {
    constructor(extension) {
        this._ext = extension;
        this._settings = extension.getSettings();
        this._iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._popup = null;
        this._idle = 0;
        this._itemActors = new Map();
        const path = GLib.get_user_special_dir(GLib.UserDirectory.DIRECTORY_DESKTOP) ??
            GLib.build_filenamev([GLib.get_home_dir(), 'Desktop']);
        this._dir = Gio.File.new_for_path(path);
        GLib.mkdir_with_parents(path, 0o755);

        this.actor = new St.Widget({reactive: true});
        global.window_group.insert_child_above(this.actor, Main.layoutManager._backgroundGroup);
        this.actor.connect('button-press-event', (_a, event) => {
            if (event.get_button() === Clutter.BUTTON_SECONDARY) {
                const [x, y] = event.get_coords();
                this._desktopMenu(x, y);
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });

        try {
            this._monitor = this._dir.monitor_directory(Gio.FileMonitorFlags.WATCH_MOVES, null);
            this._monitor.connectObject('changed', () => this._queue(), this);
        } catch (e) {
            console.warn(`Feather: cannot watch the desktop folder: ${e.message}`);
        }
        Main.layoutManager.connectObject('monitors-changed', () => this._queue(), this);
        this._queue();
    }

    _loadPositions() {
        try {
            const p = JSON.parse(this._settings.get_string('desktop-positions') || '{}');
            return p && typeof p === 'object' ? p : {};
        } catch {
            return {};
        }
    }

    _savePositions(pos) {
        this._settings.set_string('desktop-positions', JSON.stringify(pos));
    }

    _uniquePath(baseName, ext = '') {
        let candidate = GLib.build_filenamev([this._dir.get_path(), `${baseName}${ext}`]);
        let n = 2;
        while (GLib.file_test(candidate, GLib.FileTest.EXISTS)) {
            candidate = GLib.build_filenamev([this._dir.get_path(), `${baseName} ${n}${ext}`]);
            n++;
        }
        return candidate;
    }

    _createFolder() {
        const p = this._uniquePath('New Folder');
        GLib.mkdir_with_parents(p, 0o755);
        this._queue();
    }

    _createFile(baseName, ext, content = '') {
        const p = this._uniquePath(baseName, ext);
        try {
            GLib.file_set_contents(p, content);
            this._queue();
        } catch (e) {
            Main.notifyError('Could not create file', e.message);
        }
    }

    _desktopMenu(x, y) {
        this._popup?.destroy();
        const anchor = new St.Widget({x, y, width: 1, height: 1});
        Main.uiGroup.add_child(anchor);
        this._popup = new Popup(anchor, isDark(this._iface));
        this._popup.menu.connect('open-state-changed', (_m, open) => {
            if (!open)
                anchor.destroy();
        });
        this._popup.menu.addAction('New Folder', () => this._createFolder());
        this._popup.menu.addAction('New Text File', () => this._createFile('Untitled', '.txt', ''));
        this._popup.menu.addAction('New HTML File', () => this._createFile('index', '.html',
            '<!DOCTYPE html>\n<html lang="en">\n<head><meta charset="utf-8"><title>New Page</title></head>\n<body><h1>Hello</h1></body>\n</html>\n'));
        this._popup.menu.addAction('New Script', () => {
            const p = this._uniquePath('script', '.sh');
            GLib.file_set_contents(p, '#!/usr/bin/env bash\n');
            spawn(['chmod', '+x', p]);
            this._queue();
        });
        for (const wt of WIDGET_TYPES.slice(0, 4))
            this._popup.menu.addAction(`Add Widget: ${wt.label}`, () => this._ext.widgets?.addWidget(wt.type));
        this._popup.menu.addAction('Arrange Icons', () => {
            this._savePositions({});
            this._queue();
        });
        this._popup.menu.addAction('Open Desktop Folder', () => spawn(['nautilus', this._dir.get_path()]));
        this._popup.menu.addAction('Appearance & Wallpaper…', () => spawn(['feather-appearance']));
        this._popup.menu.open();
    }

    _queue() {
        if (this._idle)
            return;
        this._idle = GLib.timeout_add(GLib.PRIORITY_DEFAULT_IDLE, 180, () => {
            this._idle = 0;
            this._refresh();
            return GLib.SOURCE_REMOVE;
        });
    }

    _refresh() {
        this._popup?.destroy();
        this._popup = null;
        this.actor.destroy_all_children();
        this._itemActors.clear();
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;
        this.actor.set_position(monitor.x, monitor.y);
        this.actor.set_size(monitor.width, monitor.height - DOCK_H - 2 * MARGIN);

        let files;
        try {
            const list = this._dir.enumerate_children(
                'standard::name,standard::display-name,standard::icon,standard::is-hidden,standard::type',
                Gio.FileQueryInfoFlags.NONE, null);
            files = [];
            let info;
            while ((info = list.next_file(null))) {
                if (!info.get_is_hidden())
                    files.push(info);
            }
            list.close(null);
        } catch {
            return;
        }
        files.sort((a, b) => a.get_display_name().localeCompare(b.get_display_name()));
        const rows = Math.max(1, Math.floor((monitor.height - DOCK_H - 2 * MARGIN - 16) / CELL_H));
        const saved = this._loadPositions();

        files.forEach((info, i) => {
            const name = info.get_name();
            const item = this._item(info, monitor);
            const pos = saved[name];
            const gx = pos ? pos.x : 8 + Math.floor(i / rows) * CELL_W;
            const gy = pos ? pos.y : 8 + (i % rows) * CELL_H;
            item.set_position(gx, gy);
            this.actor.add_child(item);
            this._itemActors.set(name, {actor: item, isDir: info.get_file_type() === Gio.FileType.DIRECTORY});
        });
    }

    _item(info, monitor) {
        const name = info.get_name();
        const isDir = info.get_file_type() === Gio.FileType.DIRECTORY;
        const file = this._dir.get_child(name);
        const app = name.endsWith('.desktop')
            ? GioUnix.DesktopAppInfo.new_from_filename(file.get_path()) : null;
        const box = vbox({style_class: 'feather-desktop-box'});
        box.add_child(new St.Icon({
            gicon: app?.get_icon() ?? info.get_icon(), icon_size: 48, x_align: Clutter.ActorAlign.CENTER,
        }));
        const label = new St.Label({
            text: app?.get_display_name() ?? info.get_display_name(), x_align: Clutter.ActorAlign.CENTER,
        });
        label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
        box.add_child(label);
        const item = new St.Button({
            style_class: 'feather-desktop-item', child: box, width: CELL_W - 4, button_mask: BUTTONS,
            track_hover: true, can_focus: true, reactive: true,
        });
        const open = () => {
            try {
                if (app)
                    app.launch([], global.create_app_launch_context(0, -1));
                else
                    Gio.AppInfo.launch_default_for_uri(file.get_uri(), global.create_app_launch_context(0, -1));
            } catch (e) {
                Main.notifyError('Could not open', e.message);
            }
        };

        // Drag-and-drop reposition & drop-into-folder
        let dragging = false, moved = false, sx = 0, sy = 0, ox = 0, oy = 0, last = 0;
        item.connect('button-press-event', (_a, event) => {
            if (event.get_button() === Clutter.BUTTON_SECONDARY) {
                this._menu(item, file, open);
                return Clutter.EVENT_STOP;
            }
            if (event.get_button() === Clutter.BUTTON_PRIMARY) {
                dragging = true;
                moved = false;
                [sx, sy] = event.get_coords();
                [ox, oy] = item.get_position();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        item.connect('motion-event', (_a, event) => {
            if (!dragging)
                return Clutter.EVENT_PROPAGATE;
            const [cx, cy] = event.get_coords();
            if (Math.abs(cx - sx) + Math.abs(cy - sy) > 6)
                moved = true;
            if (moved) {
                item.opacity = 215;
                item.set_position(
                    Math.max(4, Math.min(monitor.width - CELL_W, Math.round(ox + cx - sx))),
                    Math.max(4, Math.min(monitor.height - DOCK_H - 2 * MARGIN - CELL_H, Math.round(oy + cy - sy))));
            }
            return Clutter.EVENT_STOP;
        });
        item.connect('button-release-event', () => {
            if (!dragging)
                return Clutter.EVENT_PROPAGATE;
            dragging = false;
            item.opacity = 255;
            if (!moved) {
                const now = GLib.get_monotonic_time();
                if (now - last < 500000)
                    open();
                last = now;
                return Clutter.EVENT_STOP;
            }
            const [fx, fy] = item.get_position();
            // Check if dropped onto another folder icon
            if (!isDir) {
                for (const [otherName, meta] of this._itemActors.entries()) {
                    if (otherName === name || !meta.isDir)
                        continue;
                    const [tx, ty] = meta.actor.get_position();
                    if (Math.abs(fx - tx) < 44 && Math.abs(fy - ty) < 44) {
                        const dest = this._dir.get_child(otherName).get_child(name);
                        try {
                            file.move(dest, Gio.FileCopyFlags.NONE, null, null);
                            this._queue();
                            return Clutter.EVENT_STOP;
                        } catch (e) {
                            Main.notifyError('Could not move file', e.message);
                        }
                    }
                }
            }
            // Snap cleanly to desktop grid & persist
            const snapX = 8 + Math.max(0, Math.round((fx - 8) / CELL_W)) * CELL_W;
            const snapY = 8 + Math.max(0, Math.round((fy - 8) / CELL_H)) * CELL_H;
            item.set_position(snapX, snapY);
            const saved = this._loadPositions();
            saved[name] = {x: snapX, y: snapY};
            this._savePositions(saved);
            return Clutter.EVENT_STOP;
        });
        return item;
    }

    _menu(item, file, open) {
        this._popup?.destroy();
        this._popup = new Popup(item, isDark(this._iface));
        this._popup.menu.addAction('Open', open);
        this._popup.menu.addAction('Open Desktop Folder', () => spawn(['nautilus', this._dir.get_path()]));
        this._popup.menu.addAction('Move to Trash', () => file.trash_async(GLib.PRIORITY_DEFAULT, null, (f, res) => {
            try {
                f.trash_finish(res);
            } catch (e) {
                Main.notifyError('Could not move to Trash', e.message);
            }
        }));
        this._popup.menu.open();
    }

    destroy() {
        if (this._idle)
            GLib.source_remove(this._idle);
        this._popup?.destroy();
        this._monitor?.disconnectObject(this);
        this._monitor?.cancel();
        Main.layoutManager.disconnectObject(this);
        this.actor.destroy();
    }
}
