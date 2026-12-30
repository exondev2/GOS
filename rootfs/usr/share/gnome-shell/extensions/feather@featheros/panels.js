import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';
import * as Calendar from 'resource:///org/gnome/shell/ui/calendar.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import * as Volume from 'resource:///org/gnome/shell/ui/status/volume.js';
import {Slider} from 'resource:///org/gnome/shell/ui/slider.js';

import {vbox, spawn} from './util.js';

export const mixer = () => Volume.getMixerControl();

function panel(menu) {
    const box = vbox({style_class: 'feather-panel'});
    menu.box.add_child(box);
    return box;
}

function label(text) {
    return new St.Label({text, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
}

function button(text, onClick) {
    const b = new St.Button({label: text, style_class: 'feather-panel-button', can_focus: true, x_expand: true});
    b.connect('clicked', onClick);
    return b;
}

function slider(value, onChange) {
    const s = new Slider(Math.min(1, value));
    s.x_expand = true;
    s.connect('notify::value', () => onChange(s.value));
    return s;
}

let pendingInternet = null;
const internetViews = new Set();

function refreshInternet() {
    internetViews.forEach(view => view());
}

function finishInternet() {
    if (pendingInternet === null)
        return;
    pendingInternet = null;
    refreshInternet();
}

function setInternet(nm, on) {
    if (pendingInternet !== null || nm.networking_enabled === on) {
        refreshInternet();
        return;
    }
    pendingInternet = on;
    refreshInternet();
    const changed = nm.connect('notify::networking-enabled', () => {
        if (nm.networking_enabled === on)
            done();
    });
    const timeout = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 10, () => {
        done(true);
        return GLib.SOURCE_REMOVE;
    });
    let finished = false;
    const done = timedOut => {
        if (finished)
            return;
        finished = true;
        nm.disconnect(changed);
        if (!timedOut)
            GLib.source_remove(timeout);
        finishInternet();
    };
    nm.dbus_call('/org/freedesktop/NetworkManager', 'org.freedesktop.NetworkManager', 'Enable',
        new GLib.Variant('(b)', [on]), null, -1, null, (client, res) => {
            try {
                client.dbus_call_finish(res);
            } catch (e) {
                if (!e.message.includes('AlreadyEnabledOrDisabled'))
                    Main.notify(`The internet could not be turned ${on ? 'on' : 'off'}`, e.message);
                done();
            }
        });
    if (on && !nm.wireless_enabled) {
        nm.dbus_set_property('/org/freedesktop/NetworkManager', 'org.freedesktop.NetworkManager',
            'WirelessEnabled', new GLib.Variant('b', true), -1, null, null);
    }
}

function internetStatus(nm) {
    if (pendingInternet !== null)
        return pendingInternet ? 'Turning on…' : 'Turning off…';
    if (!nm.networking_enabled)
        return 'Off';
    if (nm.primary_connection)
        return `Connected to ${nm.primary_connection.get_id()}`;
    return nm.activating_connection ? 'Connecting…' : 'Not connected';
}

function internetRow(box, nm) {
    const row = new St.BoxLayout({style_class: 'feather-row'});
    row.add_child(label('Internet'));
    box.add_child(row);
    if (!nm) {
        box.add_child(label('Not available'));
        return;
    }
    const sw = new PopupMenu.Switch(nm.networking_enabled);
    const b = new St.Button({child: sw, can_focus: true, accessible_name: 'Internet'});
    b.connect('clicked', () => {
        if (pendingInternet === null)
            setInternet(nm, !nm.networking_enabled);
    });
    row.add_child(b);
    const status = label('');
    box.add_child(status);

    const view = () => {
        sw.state = pendingInternet ?? nm.networking_enabled;
        status.text = internetStatus(nm);
    };
    internetViews.add(view);
    const ids = ['networking-enabled', 'primary-connection', 'activating-connection']
        .map(property => nm.connect(`notify::${property}`, view));
    b.connect('destroy', () => {
        internetViews.delete(view);
        ids.forEach(id => nm.disconnect(id));
    });
    view();
}

function settingsButton(box, text, page, dock) {
    box.add_child(button(text, () => {
        dock._closePopup();
        spawn(['gnome-control-center', page]);
    }));
}

function soundRow(box, dock) {
    const sink = dock.mixer.get_default_sink();
    if (!sink) {
        box.add_child(label('No audio output'));
        return;
    }
    const max = dock.mixer.get_vol_max_norm();
    const row = new St.BoxLayout({style_class: 'feather-row'});
    row.add_child(slider(sink.volume / max, v => {
        sink.volume = v * max;
        sink.push_volume();
    }));
    const mute = button(sink.is_muted ? 'Unmute' : 'Mute', () => {
        const next = !sink.is_muted;
        sink.change_is_muted(next);
        mute.label = next ? 'Unmute' : 'Mute';
    });
    mute.x_expand = false;
    row.add_child(mute);
    box.add_child(row);
}

export function calendar(menu) {
    const box = panel(menu);
    const cal = new Calendar.Calendar();
    cal.setEventSource(new Calendar.EmptyEventSource());
    cal.setDate(new Date());
    box.add_child(cal);
}

export function wifi(menu, nm, dock) {
    const box = panel(menu);
    internetRow(box, nm);
    settingsButton(box, 'Internet settings…', 'wifi', dock);
}

export function sound(menu, dock) {
    const box = panel(menu);
    box.add_child(label('Sound'));
    soundRow(box, dock);
    settingsButton(box, 'Sound settings…', 'sound', dock);
}

function chip(text, on, onClick) {
    const b = button(text, () => onClick(b));
    if (on)
        b.add_style_class_name('on');
    return b;
}

function mark(b, on) {
    if (on)
        b.add_style_class_name('on');
    else
        b.remove_style_class_name('on');
}

function switchChip(text, schema, key, value, other) {
    const settings = new Gio.Settings({schema_id: schema});
    const isOn = () => settings.get_value(key).deepUnpack() === value;
    return chip(text, isOn(), b => {
        settings.set_value(key, new GLib.Variant(typeof value === 'boolean' ? 'b' : 's', isOn() ? other : value));
        mark(b, isOn());
    });
}

const PROFILES = {'power-saver': 'Battery saver', 'balanced': 'Balanced', 'performance': 'Performance'};

function powerChip() {
    const bus = Gio.DBus.system;
    const target = ['org.freedesktop.UPower.PowerProfiles', '/org/freedesktop/UPower/PowerProfiles',
        'org.freedesktop.DBus.Properties'];
    let profiles = [], active = null, alive = true;
    const b = chip('Power mode', false, () => {
        if (!profiles.length)
            return;
        active = profiles[(profiles.indexOf(active) + 1) % profiles.length];
        b.label = PROFILES[active] ?? active;
        bus.call(...target, 'Set', new GLib.Variant('(ssv)',
            [target[0], 'ActiveProfile', new GLib.Variant('s', active)]),
        null, Gio.DBusCallFlags.NONE, -1, null, null);
    });
    b.connect('destroy', () => (alive = false));
    bus.call(...target, 'GetAll', new GLib.Variant('(s)', [target[0]]), null, Gio.DBusCallFlags.NONE, -1, null,
        (_c, res) => {
            try {
                const [props] = bus.call_finish(res).recursiveUnpack();
                if (!alive)
                    return;
                profiles = props.Profiles.map(p => p.Profile);
                active = props.ActiveProfile;
                b.label = PROFILES[active] ?? active;
            } catch {
                if (alive)
                    b.hide();
            }
        });
    return b;
}

function chipRow(box, chips) {
    const row = new St.BoxLayout({style_class: 'feather-row'});
    for (const c of chips)
        row.add_child(c);
    box.add_child(row);
}

export function controlCentre(menu, nm, dock) {
    const box = panel(menu);
    internetRow(box, nm);
    settingsButton(box, 'Internet settings…', 'network', dock);
    box.add_child(label('Sound'));
    soundRow(box, dock);

    const brightness = Main.brightnessManager?.globalScale;
    if (brightness) {
        box.add_child(label('Brightness'));
        box.add_child(slider(brightness.value, v => (brightness.value = Math.max(0.05, v))));
    }

    const shellSettings = dock._settings;
    const autoTileBtn = chip('Auto-Tile', shellSettings.get_boolean('tiling-enabled'), b => {
        const next = !shellSettings.get_boolean('tiling-enabled');
        shellSettings.set_boolean('tiling-enabled', next);
        mark(b, next);
    });

    chipRow(box, [
        switchChip('Dark mode', 'org.gnome.desktop.interface', 'color-scheme', 'prefer-dark', 'default'),
        switchChip('Night light', 'org.gnome.settings-daemon.plugins.color', 'night-light-enabled', true, false),
    ]);
    chipRow(box, [
        switchChip('Do not disturb', 'org.gnome.desktop.notifications', 'show-banners', false, true),
        powerChip(),
    ]);
    chipRow(box, [
        autoTileBtn,
        chip('Screenshot', false, () => {
            dock._closePopup();
            Main.screenshotUI.open().catch(logError);
        }),
    ]);
    chipRow(box, [
        chip('Plume Store', false, () => {
            dock._closePopup();
            spawn(['plume-store']);
        }),
        chip('Appearance', false, () => {
            dock._closePopup();
            spawn(['feather-appearance']);
        }),
    ]);

    box.add_child(new St.Widget({style_class: 'feather-hline'}));
    const power = new St.BoxLayout({style_class: 'feather-row'});
    for (const [text, argv] of [
        ['Log out', ['gnome-session-quit', '--logout', '--no-prompt']],
        ['Restart', ['systemctl', 'reboot']],
        ['Shut down', ['systemctl', 'poweroff']],
    ]) {
        power.add_child(button(text, () => {
            dock._closePopup();
            spawn(argv);
        }));
    }
    box.add_child(power);
}
