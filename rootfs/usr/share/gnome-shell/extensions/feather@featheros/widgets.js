// Lightweight draggable soft-glass desktop widgets (Clock, Calculator, Shortcuts, System Monitor, Note, Calendar).
// Only ticks when a clock or monitor widget is actually placed on the desktop.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Gio from 'gi://Gio';
import St from 'gi://St';
import * as AppFavorites from 'resource:///org/gnome/shell/ui/appFavorites.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {calculate} from './calc.js';
import {BUTTONS, Popup, isDark, vbox} from './util.js';

export const WIDGET_TYPES = [
    {type: 'clock', label: 'Clock & Date'},
    {type: 'calc', label: 'Quick Calculator'},
    {type: 'shortcuts', label: 'App Shortcuts'},
    {type: 'sysmon', label: 'System Monitor'},
    {type: 'note', label: 'Quick Note'},
    {type: 'calendar', label: 'Mini Calendar'},
];

const NOTE_PATH = GLib.build_filenamev([GLib.get_user_config_dir(), 'featheros', 'desktop-note.txt']);

function readMemPct() {
    try {
        const [, bytes] = GLib.file_get_contents('/proc/meminfo');
        const txt = new TextDecoder().decode(bytes);
        const total = Number((/MemTotal:\s+(\d+)/.exec(txt) || [])[1] || 0);
        const avail = Number((/MemAvailable:\s+(\d+)/.exec(txt) || [])[1] || 0);
        if (!total)
            return 0;
        return Math.round(((total - avail) / total) * 100);
    } catch {
        return 0;
    }
}

export class DesktopWidgets {
    constructor(settings) {
        this._settings = settings;
        this._iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._popup = null;
        this._timer = 0;
        this._prevCpu = null;
        this._nodes = [];
        this._clockLabels = [];
        this._statLabels = [];

        this.actor = new St.Widget();
        global.window_group.insert_child_above(this.actor, Main.layoutManager._backgroundGroup);

        this._settings.connectObject('changed::desktop-widgets', () => this._rebuild(), this);
        this._iface.connectObject('changed::color-scheme', () => this._rebuild(),
            'changed::clock-format', () => this._tick(), this);
        this._rebuild();
    }

    _load() {
        try {
            const arr = JSON.parse(this._settings.get_string('desktop-widgets') || '[]');
            return Array.isArray(arr) ? arr : [];
        } catch {
            return [];
        }
    }

    _save(list) {
        this._settings.set_string('desktop-widgets', JSON.stringify(list));
    }

    addWidget(type) {
        const m = Main.layoutManager.primaryMonitor;
        const list = this._load();
        const id = `${type}-${Date.now()}`;
        const offset = list.length * 24;
        const x = m ? Math.max(40, m.width - 260 - offset) : 800;
        const y = m ? Math.max(40, 60 + offset) : 60;
        list.push({id, type, x, y});
        this._save(list);
    }

    removeWidget(id) {
        const list = this._load().filter(w => w.id !== id);
        this._save(list);
    }

    _readCpuPct() {
        try {
            const [, bytes] = GLib.file_get_contents('/proc/stat');
            const line = new TextDecoder().decode(bytes).split('\n')[0];
            const parts = line.trim().split(/\s+/).slice(1).map(Number);
            const idle = parts[3] + (parts[4] || 0);
            const total = parts.reduce((a, b) => a + b, 0);
            if (!this._prevCpu) {
                this._prevCpu = {idle, total};
                return 0;
            }
            const dIdle = idle - this._prevCpu.idle;
            const dTotal = total - this._prevCpu.total;
            this._prevCpu = {idle, total};
            return dTotal > 0 ? Math.round(((dTotal - dIdle) / dTotal) * 100) : 0;
        } catch {
            return 0;
        }
    }

    _rebuild() {
        this._popup?.destroy();
        this._popup = null;
        if (this._timer) {
            GLib.source_remove(this._timer);
            this._timer = 0;
        }
        this.actor.destroy_all_children();
        this._clockLabels = [];
        this._statLabels = [];
        const dark = isDark(this._iface);
        const list = this._load();
        for (const w of list) {
            const card = this._buildCard(w, dark);
            card.set_position(w.x ?? 80, w.y ?? 80);
            this.actor.add_child(card);
        }
        if (this._clockLabels.length || this._statLabels.length) {
            this._tick();
            this._timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT_IDLE, 3, () => {
                this._tick();
                return GLib.SOURCE_CONTINUE;
            });
        }
    }

    _tick() {
        const now = GLib.DateTime.new_now_local();
        const fmt = this._iface.get_string('clock-format') === '24h' ? '%H:%M' : '%l:%M %p';
        const timeStr = now.format(fmt).trim();
        const dateStr = now.format('%A, %b %e').trim();
        for (const {time, date} of this._clockLabels) {
            time.text = timeStr;
            date.text = dateStr;
        }
        if (this._statLabels.length) {
            const cpu = this._readCpuPct();
            const mem = readMemPct();
            for (const {cpuLbl, memLbl} of this._statLabels) {
                cpuLbl.text = `CPU: ${cpu}%`;
                memLbl.text = `Memory: ${mem}%`;
            }
        }
    }

    _buildCard(w, dark) {
        const card = vbox({style_class: 'feather-widget', reactive: true, track_hover: true});
        if (dark)
            card.add_style_class_name('feather-dark');

        if (w.type === 'clock') {
            const time = new St.Label({style_class: 'feather-widget-clock', text: '--:--'});
            const date = new St.Label({style_class: 'feather-widget-date', text: ''});
            card.add_child(time);
            card.add_child(date);
            this._clockLabels.push({time, date});
        } else if (w.type === 'calc') {
            card.add_child(new St.Label({text: 'CALCULATOR', style_class: 'feather-widget-title'}));
            const entry = new St.Entry({style_class: 'feather-widget-entry', hint_text: 'e.g. 24 * 7', can_focus: true});
            const out = new St.Label({text: '= —', style_class: 'feather-widget-stat'});
            entry.clutter_text.connect('text-changed', () => {
                const v = calculate(entry.get_text());
                out.text = v !== null ? `= ${v}` : '= —';
            });
            entry.clutter_text.connect('activate', () => {
                const v = calculate(entry.get_text());
                if (v !== null)
                    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, String(v));
            });
            card.add_child(entry);
            card.add_child(out);
        } else if (w.type === 'shortcuts') {
            card.add_child(new St.Label({text: 'SHORTCUTS', style_class: 'feather-widget-title'}));
            const row = new St.BoxLayout({style: 'spacing: 8px;'});
            const favs = AppFavorites.getAppFavorites().getFavorites().slice(0, 4);
            for (const app of favs) {
                const b = new St.Button({
                    style_class: 'feather-button',
                    child: app.create_icon_texture(28),
                    can_focus: true,
                    accessible_name: app.get_name(),
                });
                b.connect('clicked', () => app.activate());
                row.add_child(b);
            }
            card.add_child(row);
        } else if (w.type === 'sysmon') {
            card.add_child(new St.Label({text: 'SYSTEM MONITOR', style_class: 'feather-widget-title'}));
            const cpuLbl = new St.Label({text: 'CPU: --%', style_class: 'feather-widget-stat'});
            const memLbl = new St.Label({text: 'Memory: --%', style_class: 'feather-widget-stat'});
            card.add_child(cpuLbl);
            card.add_child(memLbl);
            this._statLabels.push({cpuLbl, memLbl});
        } else if (w.type === 'note') {
            card.add_child(new St.Label({text: 'QUICK NOTE', style_class: 'feather-widget-title'}));
            let initial = '';
            try {
                const [, bytes] = GLib.file_get_contents(NOTE_PATH);
                initial = new TextDecoder().decode(bytes);
            } catch {
                // empty note
            }
            const entry = new St.Entry({style_class: 'feather-widget-entry', text: initial, hint_text: 'Type a quick note…', can_focus: true});
            entry.clutter_text.connect('text-changed', () => {
                try {
                    GLib.mkdir_with_parents(GLib.path_get_dirname(NOTE_PATH), 0o755);
                    GLib.file_set_contents(NOTE_PATH, entry.get_text());
                } catch {
                    // ignore
                }
            });
            card.add_child(entry);
        } else if (w.type === 'calendar') {
            const now = GLib.DateTime.new_now_local();
            card.add_child(new St.Label({text: now.format('%B %Y').toUpperCase(), style_class: 'feather-widget-title'}));
            card.add_child(new St.Label({text: now.format('%e').trim(), style_class: 'feather-widget-clock'}));
            card.add_child(new St.Label({text: now.format('%A').trim(), style_class: 'feather-widget-date'}));
        }

        // Drag to move + Right-click to remove
        let dragging = false, startX = 0, startY = 0, origX = 0, origY = 0;
        card.connect('button-press-event', (_a, event) => {
            if (event.get_button() === Clutter.BUTTON_SECONDARY) {
                this._popup?.destroy();
                this._popup = new Popup(card, isDark(this._iface));
                for (const wt of WIDGET_TYPES)
                    this._popup.menu.addAction(`Add ${wt.label}`, () => this.addWidget(wt.type));
                this._popup.menu.addAction('Remove this widget', () => this.removeWidget(w.id));
                this._popup.menu.open();
                return Clutter.EVENT_STOP;
            }
            if (event.get_button() === Clutter.BUTTON_PRIMARY) {
                dragging = true;
                [startX, startY] = event.get_coords();
                [origX, origY] = card.get_position();
                return Clutter.EVENT_STOP;
            }
            return Clutter.EVENT_PROPAGATE;
        });
        card.connect('motion-event', (_a, event) => {
            if (!dragging)
                return Clutter.EVENT_PROPAGATE;
            const [cx, cy] = event.get_coords();
            card.set_position(Math.max(0, Math.round(origX + cx - startX)), Math.max(0, Math.round(origY + cy - startY)));
            return Clutter.EVENT_STOP;
        });
        card.connect('button-release-event', () => {
            if (!dragging)
                return Clutter.EVENT_PROPAGATE;
            dragging = false;
            const [nx, ny] = card.get_position();
            const list = this._load().map(item => item.id === w.id ? {...item, x: Math.round(nx), y: Math.round(ny)} : item);
            this._save(list);
            return Clutter.EVENT_STOP;
        });
        return card;
    }

    destroy() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
        this._popup?.destroy();
        this._settings.disconnectObject(this);
        this._iface.disconnectObject(this);
        this.actor.destroy();
    }
}
