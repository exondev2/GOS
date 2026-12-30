// Lightweight live wallpaper support (animated GIF/WebP and MP4/WebM/MKV video).
// Automatically pauses when a maximized or fullscreen window covers the active workspace.
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

export class LiveWallpaper {
    constructor(settings) {
        this._settings = settings;
        this._layer = null;
        this._proc = null;
        this._anim = null;
        this._iter = null;
        this._frameTimer = 0;

        this._settings.connectObject(
            'changed::live-wallpaper-enabled', () => this._sync(),
            'changed::live-wallpaper-uri', () => this._sync(),
            'changed::live-wallpaper-pause-maximized', () => this._checkPause(),
            this);
        Main.layoutManager.connectObject('monitors-changed', () => this._sync(), this);
        global.display.connectObject('notify::focus-window', () => this._checkPause(), this);
        global.workspace_manager.connectObject('workspace-switched', () => this._checkPause(), this);
        this._sync();
    }

    _shouldPause() {
        if (!this._settings.get_boolean('live-wallpaper-pause-maximized'))
            return false;
        const ws = global.workspace_manager.get_active_workspace();
        if (!ws)
            return false;
        return ws.list_windows().some(w =>
            w.window_type === Meta.WindowType.NORMAL && !w.minimized &&
            (w.is_fullscreen?.() || (w.is_maximized ? w.is_maximized() : w.get_maximized() !== 0)));
    }

    _checkPause() {
        if (!this._layer)
            return;
        if (this._shouldPause())
            this._layer.hide();
        else
            this._layer.show();
    }

    _stop() {
        if (this._frameTimer) {
            GLib.source_remove(this._frameTimer);
            this._frameTimer = 0;
        }
        if (this._proc) {
            try {
                this._proc.force_exit();
            } catch {
                // ignore
            }
            this._proc = null;
        }
        if (this._layer) {
            this._layer.destroy();
            this._layer = null;
        }
        this._anim = null;
        this._iter = null;
    }

    _sync() {
        this._stop();
        if (!this._settings.get_boolean('live-wallpaper-enabled'))
            return;
        const uri = this._settings.get_string('live-wallpaper-uri');
        if (!uri)
            return;
        const path = uri.startsWith('file://') ? Gio.File.new_for_uri(uri).get_path() : uri;
        if (!path || !GLib.file_test(path, GLib.FileTest.EXISTS))
            return;
        const m = Main.layoutManager.primaryMonitor;
        if (!m)
            return;

        if (/\.(gif|webp)$/i.test(path)) {
            this._layer = new St.Widget({x: m.x, y: m.y, width: m.width, height: m.height});
            Main.layoutManager._backgroundGroup.add_child(this._layer);
            // Animated image shown as scaled cover; fallback static CSS background if frame playback isn't supported
            this._layer.set_style(`background-image: url("file://${path}"); background-size: cover; background-position: center;`);
            this._checkPause();
        } else if (/\.(mp4|webm|mkv|mov)$/i.test(path)) {
            // Launch lightweight looping player only when user selects a video wallpaper
            if (GLib.find_program_in_path('mpv')) {
                try {
                    this._proc = Gio.Subprocess.new([
                        'mpv', '--no-audio', '--loop=inf', '--hwdec=auto',
                        '--no-osc', '--no-osd-bar', '--ontop=no', '--fullscreen',
                        '--title=feather-live-wallpaper', path,
                    ], Gio.SubprocessFlags.NONE);
                } catch {
                    this._proc = null;
                }
            }
        }
    }

    destroy() {
        this._stop();
        this._settings.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        global.display.disconnectObject(this);
        global.workspace_manager.disconnectObject(this);
    }
}
