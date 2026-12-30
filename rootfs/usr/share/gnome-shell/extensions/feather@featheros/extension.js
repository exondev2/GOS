import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {Dock} from './dock.js';
import {DockSearch} from './search.js';
import {EmojiPicker} from './emoji.js';
import {Launcher} from './launcher.js';
import {DesktopIcons} from './desktop.js';
import {DesktopWidgets} from './widgets.js';
import {LiveWallpaper} from './wallpaper.js';
import {Tiling} from './tiling.js';
import {Fullscreen} from './fullscreen.js';
import {CursorStyle} from './cursor.js';
import {ClipboardHistory} from './clipboard.js';

export default class FeatherShell extends Extension {
    enable() {
        this._hadOverview = Main.sessionMode.hasOverview;
        Main.sessionMode.hasOverview = false;
        const panel = Main.layoutManager.panelBox;
        panel.connectObject('notify::visible', () => panel.visible && panel.hide(), this);
        panel.hide();
        Main.layoutManager.connectObject('startup-complete', () => Main.overview.hide(), this);

        const settings = this.getSettings();
        this.wallpaper = new LiveWallpaper(settings);
        this.widgets = new DesktopWidgets(settings);
        this.launcher = new Launcher(this);
        this.search = new DockSearch(this);
        this.emoji = new EmojiPicker(this);
        this.dock = new Dock(this);
        this.desktop = new DesktopIcons(this);
        this.tiling = new Tiling(settings);
        this.fullscreen = new Fullscreen(settings);
        this.clipboard = new ClipboardHistory(settings);
        this.cursor = new CursorStyle(settings);

        this._slowDown = St.Settings.get().slow_down_factor;
        St.Settings.get().slow_down_factor = this._slowDown * 0.6;

        Main.wm.addKeybinding('toggle-launcher', settings, Meta.KeyBindingFlags.NONE,
            Shell.ActionMode.NORMAL | Shell.ActionMode.POPUP, () => this.launcher.toggle());
        Main.wm.addKeybinding('toggle-search', settings, Meta.KeyBindingFlags.NONE,
            Shell.ActionMode.NORMAL | Shell.ActionMode.POPUP, () => this.search.toggle());
        Main.wm.addKeybinding('toggle-emoji', settings, Meta.KeyBindingFlags.NONE,
            Shell.ActionMode.NORMAL | Shell.ActionMode.POPUP, () => this.emoji.toggle());
    }

    disable() {
        for (const key of ['toggle-launcher', 'toggle-search', 'toggle-emoji'])
            Main.wm.removeKeybinding(key);
        this.launcher?.close();
        this.search?.destroy();
        this.emoji?.destroy();
        this.dock?.destroy();
        this.desktop?.destroy();
        this.widgets?.destroy();
        this.wallpaper?.destroy();
        this.tiling?.destroy();
        this.fullscreen?.destroy();
        this.clipboard?.destroy();
        this.cursor?.destroy();
        St.Settings.get().slow_down_factor = this._slowDown;
        this.launcher = this.search = this.emoji = this.dock = this.desktop = this.widgets =
            this.wallpaper = this.tiling = this.fullscreen = this.clipboard = this.cursor = null;
        const panel = Main.layoutManager.panelBox;
        panel.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
        Main.sessionMode.hasOverview = this._hadOverview;
        panel.show();
    }
}
