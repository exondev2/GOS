import GLib from 'gi://GLib';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {calculate} from './calc.js';
import {frost} from './glass.js';
import {DOCK_H, MARGIN, BUTTONS, Popup, vbox, isDark, blurEffect} from './util.js';

const CELL = 144;
const SIDES = 120;

export class Launcher {
    constructor(extension) {
        this._ext = extension;
        this._settings = extension.getSettings();
        this._iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._appSystem = Shell.AppSystem.get_default();
        this._actor = null;
        this._grab = null;
        this._popup = null;
        this._shown = [];
        this._wmPrefs = new Gio.Settings({schema_id: 'org.gnome.desktop.wm.preferences'});
    }

    toggle() {
        if (this._actor)
            this.close();
        else
            this.open();
    }

    _dress(actor, m) {
        const dark = isDark(this._iface);
        const blur = this._settings.get_boolean('frosted-glass');
        const strength = this._settings.get_int('launcher-blur-strength');
        const opacity = this._settings.get_int('launcher-opacity') / 100;
        const rgb = dark ? '14,18,26' : '240,245,251';
        actor.set_style(`background-color: rgba(${rgb},${blur ? Math.min(0.97, opacity + (dark ? 0.08 : 0)) : 0.94});`);
        if (!blur)
            return;
        if (global.backend.is_rendering_hardware_accelerated?.() ?? true) {
            actor.add_effect(blurEffect(strength * 10));
            return;
        }
        const background = new Gio.Settings({schema_id: 'org.gnome.desktop.background'});
        const path = Gio.File.new_for_uri(background.get_string(dark ? 'picture-uri-dark' : 'picture-uri')).get_path();
        if (!path?.match(/\.(jpe?g|png|webp)$/i))
            return;
        const height = m.height - DOCK_H - 2 * MARGIN;
        try {
            const picture = frost(path, m, {x: 0, y: 0, width: m.width, height}, strength, 0);
            this._file = `${GLib.get_user_runtime_dir()}/feather-launcher.png`;
            picture.savev(this._file, 'png', [], []);
            const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
            this._backdrop = new St.Widget({x: m.x, y: m.y, width: m.width, height,
                style: `background-image: url("file://${this._file}"); ` +
                    `background-size: ${m.width / scale}px ${height / scale}px;`});
            Main.layoutManager.addTopChrome(this._backdrop);
            St.TextureCache.get_default().emit('texture-file-changed', Gio.File.new_for_path(this._file));
        } catch (e) {
            logError(e, 'Feather: could not blur the wallpaper');
        }
    }

    open() {
        this._ext.search?.close();
        this._ext.emoji?.close();

        const m = Main.layoutManager.primaryMonitor;
        const actor = this._actor = vbox({style_class: 'feather-launcher', reactive: true});
        if (isDark(this._iface))
            actor.add_style_class_name('feather-dark');
        actor.set_position(m.x, m.y);
        actor.set_size(m.width, m.height - DOCK_H - 2 * MARGIN);
        this._dress(actor, m);

        const close = new St.Button({
            style_class: 'feather-close', x_align: Clutter.ActorAlign.END, x_expand: true,
            accessible_name: 'Close', child: new St.Icon({icon_name: 'window-close-symbolic', icon_size: 16}),
        });
        close.connect('clicked', () => this.close());
        actor.add_child(close);

        this._entry = new St.Entry({
            style_class: 'feather-search', hint_text: 'Search apps or calculate', can_focus: true,
            x_align: Clutter.ActorAlign.CENTER,
        });
        this._entry.clutter_text.connect('text-changed', () => this._fill());
        this._entry.clutter_text.connect('activate', () => this._enter());
        actor.add_child(this._entry);

        this._renaming = false;
        this._desktops = new St.BoxLayout({style_class: 'feather-desktops', x_align: Clutter.ActorAlign.CENTER});
        actor.add_child(this._desktops);
        this._fillDesktops();

        this._grid = vbox({style_class: 'feather-grid', x_align: Clutter.ActorAlign.CENTER, x_expand: true});
        const scroll = new St.ScrollView({x_expand: true, y_expand: true});
        const content = vbox({x_expand: true});
        content.add_child(this._grid);
        scroll.set_child(content);
        actor.add_child(scroll);

        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        this._columns = Math.max(3, Math.min(9, Math.floor((m.width / scale - SIDES + 8) / CELL)));
        this._apps = this._appSystem.get_installed()
            .filter(info => info.should_show())
            .map(info => this._appSystem.lookup_app(info.get_id()))
            .filter(app => app)
            .sort((a, b) => a.get_name().localeCompare(b.get_name()));
        this._words = new Map(this._apps.map(app => {
            const info = app.get_app_info();
            return [app, [app.get_name(), app.get_id(), info?.get_description?.() ?? '',
                ...info?.get_keywords?.() ?? []].join('\n').toLowerCase()];
        }));
        this._tiles = new Map();
        this._answer = null;

        Main.layoutManager.addTopChrome(actor);
        this._grab = Main.pushModal(Main.uiGroup, {actionMode: Shell.ActionMode.POPUP});
        this._stageId = global.stage.connect('captured-event', (_s, event) => {
            if (event.type() === Clutter.EventType.KEY_PRESS && event.get_key_symbol() === Clutter.KEY_Escape &&
                !this._popup?.menu.isOpen) {
                if (this._renaming) {
                    this._renaming = false;
                    this._fillDesktops();
                    this._entry.grab_key_focus();
                } else {
                    this.close();
                }
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        this._fill();
        this._entry.grab_key_focus();
        actor.opacity = 0;
        actor.ease({opacity: 255, duration: 120, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }

    // ---------------------------------------------------------------- virtual desktops + activity preview
    _desktopName(i) {
        return this._wmPrefs.get_strv('workspace-names')[i]?.trim() || `Desktop ${i + 1}`;
    }

    _setDesktopName(i, name) {
        const names = this._wmPrefs.get_strv('workspace-names');
        while (names.length <= i)
            names.push('');
        names[i] = name.trim();
        this._wmPrefs.set_strv('workspace-names', names);
    }

    _workspaceApps(workspace) {
        const tracker = Shell.WindowTracker.get_default();
        const seen = new Map();
        const windows = workspace.list_windows().filter(w =>
            w.window_type === Meta.WindowType.NORMAL && !w.skip_taskbar);
        for (const w of windows) {
            const app = tracker.get_window_app(w);
            if (app && !seen.has(app.get_id()))
                seen.set(app.get_id(), app);
        }
        return [...seen.values()];
    }

    _fillDesktops() {
        const manager = global.workspace_manager;
        this._popup?.destroy();
        this._popup = null;
        this._desktops.destroy_all_children();
        const active = manager.get_active_workspace_index();

        for (let i = 0; i < manager.n_workspaces; i++) {
            const ws = manager.get_workspace_by_index(i);
            const running = this._workspaceApps(ws);
            const chipInner = vbox({style: 'spacing: 3px;', x_align: Clutter.ActorAlign.CENTER});
            const topRow = new St.BoxLayout({style: 'spacing: 6px;', x_align: Clutter.ActorAlign.CENTER});
            topRow.add_child(new St.Label({text: this._desktopName(i), y_align: Clutter.ActorAlign.CENTER}));
            if (running.length > 0) {
                topRow.add_child(new St.Label({
                    text: `${running.length}`,
                    style_class: 'feather-desk-badge',
                    y_align: Clutter.ActorAlign.CENTER,
                }));
            }
            chipInner.add_child(topRow);

            // Show compact activity strip: icons + truncated app names running on this desktop
            const meta = new St.BoxLayout({style_class: 'feather-desk-meta', x_align: Clutter.ActorAlign.CENTER});
            if (running.length > 0) {
                for (const app of running.slice(0, 4))
                    meta.add_child(app.create_icon_texture(16));
                const summary = running.slice(0, 2).map(a => a.get_name()).join(', ') +
                    (running.length > 2 ? ` +${running.length - 2}` : '');
                meta.add_child(new St.Label({
                    text: summary,
                    style: 'font-size: 10px; opacity: 0.85;',
                    y_align: Clutter.ActorAlign.CENTER,
                }));
            } else {
                meta.add_child(new St.Label({
                    text: 'No active apps',
                    style: 'font-size: 10px; opacity: 0.65;',
                    y_align: Clutter.ActorAlign.CENTER,
                }));
            }
            chipInner.add_child(meta);

            const chip = new St.Button({
                style_class: 'feather-desk',
                child: chipInner,
                can_focus: true,
                button_mask: BUTTONS,
                accessible_name: `${this._desktopName(i)}: ${running.map(a => a.get_name()).join(', ') || 'No active apps'}`,
            });
            if (i === active)
                chip.add_style_class_name('on');
            chip.connect('clicked', (_b, clicked) => {
                if (clicked === Clutter.BUTTON_SECONDARY) {
                    this._desktopMenu(i, chip);
                } else if (i === manager.get_active_workspace_index()) {
                    this._rename(i, chip);
                } else {
                    const workspace = manager.get_workspace_by_index(i);
                    this.close();
                    workspace.activate(global.get_current_time());
                }
            });
            this._desktops.add_child(chip);
        }

        const add = new St.Button({
            style_class: 'feather-desk',
            label: '+ New desktop',
            can_focus: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        add.connect('clicked', () => {
            const workspace = manager.append_new_workspace(false, global.get_current_time());
            workspace.activate(global.get_current_time());
            this._fillDesktops();
        });
        this._desktops.add_child(add);
    }

    _desktopMenu(i, chip) {
        this._popup?.destroy();
        this._popup = new Popup(chip, isDark(this._iface));
        this._popup.menu.addAction('Rename', () => this._rename(i, chip));
        const manager = global.workspace_manager;
        if (manager.n_workspaces > 1) {
            this._popup.menu.addAction('Close this desktop', () => {
                const names = this._wmPrefs.get_strv('workspace-names');
                names.splice(i, 1);
                this._wmPrefs.set_strv('workspace-names', names);
                manager.remove_workspace(manager.get_workspace_by_index(i), global.get_current_time());
                this._fillDesktops();
            });
        }
        this._popup.menu.open();
    }

    _rename(i, chip) {
        if (this._renaming)
            return;
        this._renaming = true;
        const entry = new St.Entry({style_class: 'feather-desk-name', text: this._desktopName(i), can_focus: true});
        this._desktops.replace_child(chip, entry);
        chip.destroy();
        const done = () => {
            if (!this._renaming || !this._actor)
                return;
            this._renaming = false;
            this._setDesktopName(i, entry.get_text());
            this._fillDesktops();
            this._entry.grab_key_focus();
        };
        entry.clutter_text.connect('activate', done);
        entry.clutter_text.connect('key-focus-out', done);
        this._renameIdle = GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            this._renameIdle = 0;
            entry.grab_key_focus();
            entry.clutter_text.set_selection(0, -1);
            return GLib.SOURCE_REMOVE;
        });
    }

    _fill() {
        const q = this._entry.get_text().trim().toLowerCase();
        this._shown = this._apps.filter(app => !q || this._words.get(app).includes(q));
        if (q) {
            const rank = app => app.get_name().toLowerCase().startsWith(q) ? 0 : 1;
            this._shown.sort((a, b) => rank(a) - rank(b));
        }
        this._popup?.destroy();
        this._popup = null;
        for (const row of this._grid.get_children()) {
            for (const child of row.get_children()) {
                if (child._featherTile)
                    row.remove_child(child);
            }
        }
        this._grid.destroy_all_children();
        this._answer = calculate(q);
        if (this._answer !== null) {
            const result = new St.Button({
                style_class: 'feather-result', label: `= ${this._answer}    (Enter to copy)`, can_focus: true,
                x_align: Clutter.ActorAlign.CENTER,
            });
            result.connect('clicked', () => this._enter());
            this._grid.add_child(result);
        }
        let row = null;
        this._shown.forEach((app, i) => {
            if (i % this._columns === 0) {
                row = new St.BoxLayout({style_class: 'feather-grid-row'});
                this._grid.add_child(row);
            }
            let tile = this._tiles.get(app);
            if (!tile) {
                tile = this._tile(app);
                tile._featherTile = true;
                this._tiles.set(app, tile);
            }
            row.add_child(tile);
        });
    }

    _enter() {
        if (this._answer !== null) {
            St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, String(this._answer));
            this.close();
        } else if (this._shown[0]) {
            this._launch(this._shown[0]);
        }
    }

    _tile(app) {
        const box = vbox({style_class: 'feather-tile-box'});
        const icon = app.create_icon_texture(this._settings.get_int('launcher-icon-size'));
        icon.x_align = Clutter.ActorAlign.CENTER;
        box.add_child(icon);
        const name = new St.Label({text: app.get_name(), x_align: Clutter.ActorAlign.CENTER});
        box.add_child(name);
        const tile = new St.Button({
            style_class: 'feather-tile', child: box, can_focus: true, track_hover: true, button_mask: BUTTONS,
        });
        tile.connect('clicked', (_b, clicked) => {
            if (clicked === Clutter.BUTTON_SECONDARY)
                this._menu(app, tile);
            else
                this._launch(app);
        });
        return tile;
    }

    _menu(app, tile) {
        const favorites = AppFavorites.getAppFavorites();
        const pinned = favorites.isFavorite(app.get_id());
        this._popup?.destroy();
        this._popup = new Popup(tile, isDark(this._iface));
        this._popup.menu.addAction(pinned ? 'Remove from Dock' : 'Keep in Dock', () => {
            if (pinned)
                favorites.removeFavorite(app.get_id());
            else
                favorites.addFavorite(app.get_id());
        });
        this._popup.menu.open();
    }

    _launch(app) {
        this.close();
        app.activate();
    }

    close() {
        if (!this._actor)
            return;
        global.stage.disconnect(this._stageId);
        this._renaming = false;
        if (this._renameIdle)
            GLib.source_remove(this._renameIdle);
        this._renameIdle = 0;
        this._popup?.destroy();
        this._popup = null;
        Main.popModal(this._grab);
        this._grab = null;
        for (const tile of this._tiles.values()) {
            if (!tile.get_parent())
                tile.destroy();
        }
        this._actor.destroy();
        this._actor = null;
        this._backdrop?.destroy();
        this._backdrop = null;
        this._tiles = this._words = this._apps = null;
        this._shown = [];
    }
}
