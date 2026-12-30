import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

// These have their own F11, which also hides their toolbars; the key is left to them.
const OWN_F11 = new Set(['org.mozilla.firefox', 'firefox', 'org.gnome.Showtime', 'org.gnome.Loupe',
    'org.gnome.Papers', 'chromium-browser', 'google-chrome', 'vlc'].map(id => `${id}.desktop`));

// F11 makes any other app fill the screen.
export class Fullscreen {
    constructor(settings) {
        this._settings = settings;
        this._bound = false;
        global.display.connectObject('notify::focus-window', () => this._sync(), this);
        this._sync();
    }

    _sync() {
        const window = global.display.focus_window;
        const app = window && Shell.WindowTracker.get_default().get_window_app(window);
        const want = !!window && window.window_type === Meta.WindowType.NORMAL && !OWN_F11.has(app?.get_id());
        if (want === this._bound)
            return;
        this._bound = want;
        if (!want) {
            Main.wm.removeKeybinding('toggle-fullscreen-app');
            return;
        }
        Main.wm.addKeybinding('toggle-fullscreen-app', this._settings, Meta.KeyBindingFlags.NONE,
            Shell.ActionMode.NORMAL, () => {
                const focused = global.display.focus_window;
                if (focused?.is_fullscreen())
                    focused.unmake_fullscreen();
                else
                    focused?.make_fullscreen();
            });
    }

    destroy() {
        global.display.disconnectObject(this);
        if (this._bound)
            Main.wm.removeKeybinding('toggle-fullscreen-app');
        this._bound = false;
    }
}
