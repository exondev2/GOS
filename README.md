# Feather OS 2.0

Feather OS 2.0 is a lightweight, modern desktop operating system built on **Fedora 45** and **GNOME 51**. It pairs a reliable, up-to-date foundation with a clean, custom desktop experience—featuring Feather's own dock, app launcher, popups, and desktop icons.

## Preview

![Feather OS 2.0 with the illustrated wallpaper](screenshots/illustration.png)

![Feather OS 2.0 with a photo wallpaper](screenshots/photo.png)

## Which Edition Should I Choose?

* **Minimal:** Best for older computers, virtual machines, or anyone who wants the lightest possible setup. Includes English language support and essential fonts.

* **Full:** Best for everyday use and multilingual users. Includes all Fedora language packs, spell-checking dictionaries, input methods, and fonts.

| Feature | Minimal | Full | 
| ----- | ----- | ----- | 
| Languages | English | All languages supported by Fedora | 
| Fonts | Essential set (Noto, Inter, Adwaita, emoji) | Complete font collection | 
| Extra files | Trimmed (no extra manuals or docs) | Trimmed (no extra manuals or docs) | 
| Background services | Lightest setup for lower memory use | Standard desktop setup | 

## System Requirements

| Requirement | Minimal | Full | 
| ----- | ----- | ----- | 
| Typical idle RAM (estimate) | 1–1.3 GB | 1–1.6 GB | 
| Recommended RAM | 1.3 GB | 2.5 GB | 
| Minimum storage | 5 GB | 8 GB | 

> **Note:** Memory and storage figures are estimates, not guarantees. Actual usage depends on your hardware, graphics drivers, background apps, and settings. Feather OS is provided as-is without warranty of any kind.

* **Using a Virtual Machine?** Turn on **3D acceleration** in your VM settings for smoother graphics and lower memory usage.

* **Installing Apps:** Feather OS does not include a graphical app store. You can install apps anytime from the terminal with `sudo dnf install <app-name>`.

## Getting Started & Everyday Features

* **App Launcher & Workspaces:** Press `Super + Space` to search for apps or use the built-in calculator. Open the launcher to add a new desktop workspace; click the active workspace (or right-click any workspace) to rename it.

* **Custom Mouse Pointers:** Go to **Settings > Mouse & Touchpad** to pick a new pointer, import a cursor theme (`.tar.gz`, `.tar.xz`, `.zip`), or turn a PNG/SVG image into your cursor.

* **Desktop Icons:** Double-click to open items or move them to the Trash. For dragging to rearrange, renaming, or copy/paste, use the **Files** app.

* **Dock Controls:** Right-click the **Apps** button to resize dock icons or turn off the frosted glass effect (helpful on older hardware without a GPU). Middle-click an icon to open a new window, or scroll over it to switch between open windows.

* **Control Centre:** Quickly toggle Dark Mode, Night Light, Do Not Disturb, power modes, and screenshots.

* **Check Memory Usage:** Open a terminal and run `feather-memory` to see how your system is using RAM.

## Keyboard Shortcuts

| Shortcut | Action | 
| ----- | ----- | 
| `Super + Space` | Open App Launcher (also works as a calculator) | 
| `Super + E` | Open Files | 
| `Super + T` | Open Terminal | 
| `Ctrl + Shift + Esc` | Open Task Manager | 
| `Super + I` | Switch input language | 
| `Super + Arrows` | Snap, maximize, restore, or minimize windows | 
| `Super + Z` | Choose a snap layout (halves, thirds, or quarters) | 
| `Alt + Tab` | Switch between open windows (`Super + Tab` switches apps) | 
| `Super + D` | Show desktop | 
| `Super + V` | Open clipboard history (cleared when you restart) | 
| `F11` | Toggle full screen | 
| `Super + Ctrl + Left / Right` | Switch workspace (add `Shift` to move the current window) | 
| `Super + Shift + S` | Take a screenshot | 

*Tip: You can also drag any window to the side of the screen for half-screen, a corner for a quarter-screen, or the top edge to maximize.*

## Video Playback

Feather OS uses Fedora's standard video stack (**Videos/Showtime**, GStreamer, VA-API, and OpenH264). On some computers, certain video formats may use the processor instead of the graphics card. If video playback ever feels choppy, installing `mesa-va-drivers-freeworld` (for AMD) or `intel-media-driver` (for Intel) from RPM Fusion enables hardware video acceleration.

## What's New Since Feather OS 1.x (Debian)

| Component | Feather OS 1.x (Debian) | Feather OS 2.0 (Fedora 45) | 
| ----- | ----- | ----- | 
| System & Graphics | Debian 13, Openbox, picom, X11 | Fedora 45, GNOME 51, Wayland | 
| Files & Settings | FOS Files & FOS Settings | GNOME Files & Settings | 
| Web Browser | Helium | Firefox | 
| App Icons | Custom Feather icons | Each app's original icon | 
| Video Player | `mpv` | Videos (Showtime) | 
| Installer & Login | Calamares & custom login | Fedora installer, GNOME Initial Setup, GDM | 

## How Feather OS Stays Fast and Light

Feather OS is tuned out of the box to stay responsive and save disk space:

* Uses compressed storage (`btrfs` with `zstd`) to make better use of your drive.

* Removes temporary installer files automatically after setup finishes.

* Uses smart memory compression (`zram`) so your system stays smooth with apps open.

* Turns off unnecessary background services (such as background file indexing, smart card readers, and mobile broadband helpers).

* Includes lighter default settings for Firefox.

In the **Minimal** edition, extra features like online accounts, input method services, event sounds, network logins, and automatic firmware updates are also turned off to save even more resources.

## Building Feather OS from Source (For Developers)

If you want to build your own ISO image, the output ISO and a package list will be saved in the `out/` folder.

### Building Locally on Fedora 45

```
sudo setenforce 0 && sudo ./build.sh minimal && sudo setenforce 1
sudo setenforce 0 && sudo ./build.sh full    && sudo setenforce 1

```

### Building with Docker (Other Linux Distributions)

Requires roughly **40 GB of free disk space**:

```
docker run --rm --privileged -v /dev:/dev -v "$PWD":/work -w /work fedora:45 bash ./build.sh minimal

```

## Wallpaper Credits

| Wallpaper | Creator | License |
| ----- | ----- | ----- |
| [Mount Fuji with golden reeds](https://unsplash.com/photos/esOlM9F7KM0) (photo preview) | Luke Robinson | [Unsplash License](https://unsplash.com/license) |
