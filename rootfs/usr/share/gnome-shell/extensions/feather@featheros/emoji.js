// Compact soft-glass Emoji & GIF picker popup anchored above the dock (also Super + .).
// Zero telemetry, zero external network calls by default; GIF tab browses ~/Pictures/GIFs cleanly.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {DOCK_H, MARGIN, isDark, spawn, vbox, blurEffect} from './util.js';

const EMOJIS = [
    ['😀', 'happy smile grin'], ['😃', 'happy smile'], ['😄', 'smile joy laugh'], ['😁', 'grin teeth'],
    ['😅', 'sweat smile nervous'], ['😂', 'laugh cry tears lol'], ['🤣', 'rofl laugh'], ['😊', 'blush smile warm'],
    ['😇', 'angel halo innocent'], ['🙂', 'slight smile'], ['😉', 'wink'], ['😍', 'love heart eyes'],
    ['🥰', 'love hearts adore'], ['😘', 'kiss love'], ['😋', 'yum food tongue'], ['😎', 'cool sunglasses'],
    ['🤩', 'star eyes wow'], ['🥳', 'party celebrate'], ['😏', 'smirk'], ['🤔', 'think hmm'],
    ['🤨', 'raised eyebrow'], ['😐', 'neutral'], ['😑', 'expressionless'], ['🙄', 'eyeroll'],
    ['😮', 'surprised oh'], ['😲', 'astonished'], ['🥺', 'pleading cute'], ['😢', 'cry sad tear'],
    ['😭', 'sob cry loud'], ['😤', 'steam angry huff'], ['😡', 'angry mad'], ['🤯', 'mind blown explode'],
    ['😱', 'scream shock'], ['😴', 'sleep zzz'], ['🤗', 'hug warm'], ['🤭', 'giggle oops'],
    ['👍', 'thumbs up yes ok'], ['👎', 'thumbs down no'], ['👏', 'clap applause'], ['🙌', 'hooray hands'],
    ['🙏', 'pray please thanks'], ['🤝', 'handshake deal'], ['✌️', 'peace victory'], ['🤞', 'fingers crossed luck'],
    ['👌', 'ok perfect'], ['👋', 'wave hello bye'], ['💪', 'strong muscle flex'], ['🫡', 'salute respect'],
    ['❤️', 'heart love red'], ['🧡', 'heart orange'], ['💛', 'heart yellow'], ['💚', 'heart green'],
    ['💙', 'heart blue'], ['💜', 'heart purple'], ['🖤', 'heart black'], ['🤍', 'heart white'],
    ['💔', 'broken heart'], ['💖', 'sparkle heart'], ['💯', '100 perfect'], ['🔥', 'fire hot lit'],
    ['⭐', 'star'], ['🌟', 'glowing star'], ['✨', 'sparkles magic'], ['⚡', 'lightning bolt fast'],
    ['🎉', 'party confetti celebrate'], ['🎊', 'confetti ball'], ['🎁', 'gift present'], ['🏆', 'trophy win'],
    ['🚀', 'rocket launch fast'], ['💡', 'idea bulb'], ['🎵', 'music note'], ['🎧', 'headphones'],
    ['🎮', 'game controller'], ['💻', 'laptop computer'], ['📱', 'phone mobile'], ['📷', 'camera photo'],
    ['☀️', 'sun bright warm'], ['🌙', 'moon night'], ['🌈', 'rainbow'], ['☁️', 'cloud'],
    ['❄️', 'snow cold'], ['🌧️', 'rain'], ['🌸', 'flower blossom'], ['🌿', 'leaf plant nature'],
    ['🐶', 'dog puppy'], ['🐱', 'cat kitty'], ['🐼', 'panda'], ['🦊', 'fox'],
    ['🐧', 'penguin'], ['🦋', 'butterfly'], ['🐢', 'turtle'], ['🦄', 'unicorn'],
    ['☕', 'coffee'], ['🍵', 'tea'], ['🍕', 'pizza'], ['🍔', 'burger'],
    ['🍟', 'fries'], ['🍣', 'sushi'], ['🍦', 'ice cream'], ['🍩', 'donut'],
    ['✅', 'check done yes'], ['❌', 'cross wrong no'], ['⚠️', 'warning alert'], ['❓', 'question'],
    ['💬', 'chat speech bubble'], ['📌', 'pin'], ['🔒', 'lock secure'], ['🔔', 'bell notify'],
];

const COLS = 7;

export class EmojiPicker {
    constructor(extension) {
        this._ext = extension;
        this._settings = extension.getSettings();
        this._iface = new Gio.Settings({schema_id: 'org.gnome.desktop.interface'});
        this._layer = null;
        this._grab = null;
        this._tab = 'emoji';
        this._gifDir = GLib.build_filenamev([GLib.get_home_dir(), 'Pictures', 'GIFs']);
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
        this._ext.search?.close();

        const m = Main.layoutManager.primaryMonitor;
        if (!m)
            return;
        const dark = isDark(this._iface);
        const layer = new St.Widget({reactive: true, x: m.x, y: m.y, width: m.width, height: m.height});
        const card = vbox({style_class: 'feather-emoji-popup', reactive: true});
        if (dark)
            card.add_style_class_name('feather-dark');
        if (this._settings.get_boolean('frosted-glass') &&
            (global.backend.is_rendering_hardware_accelerated?.() ?? true))
            card.add_effect(blurEffect(32));

        // Tabs
        const tabs = new St.BoxLayout({style_class: 'feather-emoji-tabs', x_expand: true});
        this._emojiTabBtn = new St.Button({label: 'Emoji', style_class: 'feather-emoji-tab', can_focus: true, x_expand: true});
        this._gifTabBtn = new St.Button({label: 'GIFs', style_class: 'feather-emoji-tab', can_focus: true, x_expand: true});
        this._emojiTabBtn.connect('clicked', () => {
            this._tab = 'emoji';
            this._syncTabs();
            this._render();
        });
        this._gifTabBtn.connect('clicked', () => {
            this._tab = 'gif';
            this._syncTabs();
            this._render();
        });
        tabs.add_child(this._emojiTabBtn);
        tabs.add_child(this._gifTabBtn);
        card.add_child(tabs);

        this._entry = new St.Entry({
            style_class: 'feather-search-popup-entry',
            hint_text: 'Search emoji or GIF…',
            can_focus: true,
            x_expand: true,
            style: 'padding: 7px 10px; font-size: 13px;',
        });
        this._entry.clutter_text.connect('text-changed', () => this._render());
        card.add_child(this._entry);

        this._body = vbox({style_class: 'feather-clip-list', x_expand: true});
        const scroll = new St.ScrollView({style: 'max-height: 250px;', x_expand: true});
        scroll.set_child(this._body);
        card.add_child(scroll);

        this._status = new St.Label({
            text: 'Click any item to copy, then paste (Ctrl+V)',
            style_class: 'feather-search-row-sub',
            x_align: Clutter.ActorAlign.CENTER,
        });
        card.add_child(this._status);

        layer.add_child(card);
        Main.layoutManager.addTopChrome(layer);

        const w = 348, h = 380;
        const x = Math.max(12, m.width - w - 24);
        const y = Math.max(16, m.height - DOCK_H - 2 * MARGIN - h - 8);
        card.set_position(x, y);
        card.set_width(w);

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

        this._layer = layer;
        this._syncTabs();
        this._render();
        this._entry.grab_key_focus();
        card.opacity = 0;
        card.translation_y = 14;
        card.ease({opacity: 255, translation_y: 0, duration: 130, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
    }

    _syncTabs() {
        if (this._tab === 'emoji') {
            this._emojiTabBtn.add_style_class_name('on');
            this._gifTabBtn.remove_style_class_name('on');
        } else {
            this._gifTabBtn.add_style_class_name('on');
            this._emojiTabBtn.remove_style_class_name('on');
        }
    }

    _render() {
        this._body.destroy_all_children();
        const q = this._entry.get_text().trim().toLowerCase();
        if (this._tab === 'emoji') {
            const list = EMOJIS.filter(([e, kw]) => !q || e.includes(q) || kw.includes(q));
            let row = null;
            list.forEach(([char, kw], i) => {
                if (i % COLS === 0) {
                    row = new St.BoxLayout({style: 'spacing: 4px;'});
                    this._body.add_child(row);
                }
                const btn = new St.Button({
                    label: char,
                    style_class: 'feather-emoji-cell',
                    can_focus: true,
                    accessible_name: kw,
                });
                btn.connect('clicked', () => {
                    St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, char);
                    this._status.text = `Copied ${char} — press Ctrl+V to paste`;
                });
                row.add_child(btn);
            });
            if (!list.length)
                this._body.add_child(new St.Label({text: 'No matching emoji', style_class: 'feather-search-row-sub'}));
        } else {
            GLib.mkdir_with_parents(this._gifDir, 0o755);
            const openDirBtn = new St.Button({
                label: 'Open GIFs folder (~/Pictures/GIFs)',
                style_class: 'feather-panel-button',
                can_focus: true,
                x_expand: true,
            });
            openDirBtn.connect('clicked', () => {
                this.close();
                spawn(['nautilus', this._gifDir]);
            });
            this._body.add_child(openDirBtn);

            let files = [];
            try {
                const dir = Gio.File.new_for_path(this._gifDir);
                const list = dir.enumerate_children('standard::name,standard::display-name', Gio.FileQueryInfoFlags.NONE, null);
                let info;
                while ((info = list.next_file(null))) {
                    const n = info.get_name();
                    if (/\.(gif|webp)$/i.test(n) && (!q || n.toLowerCase().includes(q)))
                        files.push(n);
                }
                list.close(null);
            } catch {
                // ignore
            }
            if (!files.length) {
                this._body.add_child(new St.Label({
                    text: 'Drop .gif or .webp files into ~/Pictures/GIFs to browse and copy them instantly.',
                    style_class: 'feather-search-row-sub',
                    style: 'padding: 12px 4px;',
                }));
            } else {
                for (const name of files.slice(0, 30)) {
                    const full = GLib.build_filenamev([this._gifDir, name]);
                    const btn = new St.Button({
                        style_class: 'feather-search-row',
                        can_focus: true,
                        x_expand: true,
                        child: new St.Label({text: `🎞  ${name}`}),
                    });
                    btn.connect('clicked', () => {
                        St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, `file://${full}`);
                        this._status.text = `Copied ${name} URI — paste to attach`;
                    });
                    this._body.add_child(btn);
                }
            }
        }
    }

    close() {
        if (!this._layer)
            return;
        const layer = this._layer;
        this._layer = null;
        this._entry = null;
        this._body = null;
        this._status = null;
        Main.popModal(this._grab);
        this._grab = null;
        layer.destroy();
    }

    destroy() {
        this.close();
    }
}
