"""Your own mouse pointers: from a downloaded pointer theme, or from one picture.

GNOME 51 draws the pointer from SVG files (icons/<theme>/cursors_scalable); older programs that
still use X11 read bitmap files (icons/<theme>/cursors). A theme made here has both.
Everything goes to the user's own icon folder.
"""
import base64
import json
import os
import shutil
import struct
import tarfile
import tempfile
import zipfile

import gi

gi.require_version('GdkPixbuf', '2.0')
from gi.repository import GdkPixbuf, GLib

MAX_UNPACKED = 200 * 1024 * 1024
BASE_THEME = '/usr/share/icons/Glint-Dark'
# the names GNOME asks for, each with the older names a theme may use instead
NAMES = {
    'default': ['left_ptr', 'arrow'], 'context-menu': [], 'help': ['question_arrow', 'left_ptr_help'],
    'pointer': ['hand2', 'hand1', 'hand'], 'progress': ['left_ptr_watch', 'half-busy'], 'wait': ['watch'],
    'cell': ['plus'], 'crosshair': ['cross'], 'text': ['xterm', 'ibeam'], 'vertical-text': [],
    'alias': ['link', 'dnd-link'], 'copy': ['dnd-copy'], 'move': ['fleur', 'dnd-move'],
    'no-drop': ['dnd-no-drop'], 'not-allowed': ['crossed_circle', 'forbidden'], 'grab': ['openhand'],
    'grabbing': ['closedhand', 'dnd-none'], 'e-resize': ['right_side'], 'n-resize': ['top_side'],
    'ne-resize': ['top_right_corner'], 'nw-resize': ['top_left_corner'], 's-resize': ['bottom_side'],
    'se-resize': ['bottom_right_corner'], 'sw-resize': ['bottom_left_corner'], 'w-resize': ['left_side'],
    'ew-resize': ['sb_h_double_arrow', 'h_double_arrow'], 'ns-resize': ['sb_v_double_arrow', 'v_double_arrow'],
    'nesw-resize': ['fd_double_arrow', 'size_bdiag'], 'nwse-resize': ['bd_double_arrow', 'size_fdiag'],
    'col-resize': ['split_h'], 'row-resize': ['split_v'], 'all-scroll': [], 'zoom-in': [], 'zoom-out': [],
    'dnd-ask': ['copy'], 'all-resize': ['move', 'fleur'],
}
SIZES = (24, 32, 48, 64, 96)


def user_icons():
    return os.path.join(GLib.get_user_data_dir(), 'icons')


def is_added(theme):
    return os.path.isdir(os.path.join(user_icons(), theme, 'cursors'))


def remove(theme):
    if is_added(theme):
        shutil.rmtree(os.path.join(user_icons(), theme))


def _free_name(name):
    name = ''.join(c if c.isalnum() or c in ' -_' else '-' for c in name).strip(' -_') or 'My-Pointer'
    name = name.replace(' ', '-')[:40]
    taken = lambda n: any(os.path.exists(os.path.join(d, 'icons', n))
                          for d in [GLib.get_user_data_dir(), *GLib.get_system_data_dirs()])
    candidate, i = name, 2
    while taken(candidate):
        candidate, i = f'{name}-{i}', i + 1
    return candidate


def _index(folder, name):
    with open(os.path.join(folder, 'index.theme'), 'w') as f:
        f.write(f'[Icon Theme]\nName={name}\n')


def _png(width, height, rgba):
    pixbuf = GdkPixbuf.Pixbuf.new_from_bytes(GLib.Bytes.new(rgba), GdkPixbuf.Colorspace.RGB, True, 8,
                                             width, height, width * 4)
    return pixbuf.save_to_bufferv('png', [], [])[1]


def _svg(png, width, height):
    data = base64.b64encode(png).decode()
    return (f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" '
            f'width="{width}" height="{height}" viewBox="0 0 {width} {height}">'
            f'<image width="{width}" height="{height}" xlink:href="data:image/png;base64,{data}"/></svg>')


def _write_shape(folder, frames):
    """frames: (png, width, height, hot x, hot y, nominal size, delay in ms)."""
    os.makedirs(folder, exist_ok=True)
    meta = []
    for i, (png, width, height, x, y, size, delay) in enumerate(frames):
        with open(os.path.join(folder, f'{i:03}.svg'), 'w') as f:
            f.write(_svg(png, width, height))
        entry = {'filename': f'{i:03}.svg', 'hotspot_x': x, 'hotspot_y': y, 'nominal_size': size}
        if len(frames) > 1:
            entry['delay'] = delay or 50
        meta.append(entry)
    with open(os.path.join(folder, 'metadata.json'), 'w') as f:
        json.dump(meta, f)


# ---------------------------------------------------------------- downloaded themes
def _read_xcursor(path):
    """The frames of the largest useful size in an X11 cursor file."""
    with open(path, 'rb') as f:
        data = f.read(32 * 1024 * 1024)
    if data[:4] != b'Xcur':
        raise ValueError('not a cursor file')
    header, _version, count = struct.unpack_from('<III', data, 4)
    images = {}
    for i in range(min(count, 1000)):
        kind, size, position = struct.unpack_from('<III', data, header + 12 * i)
        if kind == 0xfffd0002:
            images.setdefault(size, []).append(position)
    if not images:
        raise ValueError('empty cursor file')
    size = max((s for s in images if s <= 96), default=min(images))
    frames = []
    for position in images[size]:
        width, height, x, y, delay = struct.unpack_from('<IIIII', data, position + 16)
        if not (0 < width <= 512 and 0 < height <= 512):
            raise ValueError('bad cursor size')
        pixels = bytearray(data[position + 36:position + 36 + width * height * 4])
        # stored as premultiplied BGRA; PNG wants plain RGBA
        for p in range(0, len(pixels), 4):
            b, g, r, a = pixels[p:p + 4]
            if 0 < a < 255:
                r, g, b = (min(255, c * 255 // a) for c in (r, g, b))
            pixels[p:p + 4] = (r, g, b, a)
        frames.append((_png(width, height, bytes(pixels)), width, height, x, y, size, delay))
    return frames


def _make_scalable(theme):
    """Give a theme that only has X11 cursors the SVG files GNOME needs."""
    bitmaps = os.path.join(theme, 'cursors')
    for name, others in NAMES.items():
        for candidate in [name, *others]:
            path = os.path.realpath(os.path.join(bitmaps, candidate))
            if path.startswith(os.path.realpath(theme) + os.sep) and os.path.isfile(path):
                try:
                    _write_shape(os.path.join(theme, 'cursors_scalable', name), _read_xcursor(path))
                    break
                except (ValueError, struct.error):
                    continue


def _unpack(archive, folder):
    if zipfile.is_zipfile(archive):
        with zipfile.ZipFile(archive) as z:
            if sum(i.file_size for i in z.infolist()) > MAX_UNPACKED:
                raise ValueError('The file is too large.')
            z.extractall(folder)        # zipfile drops "..", and makes links into plain files
    else:
        with tarfile.open(archive) as t:
            if sum(m.size for m in t.getmembers()) > MAX_UNPACKED:
                raise ValueError('The file is too large.')
            t.extractall(folder, filter='data')     # refuses anything reaching outside the folder


def add_theme(archive):
    """Install the pointer themes inside a .tar.gz, .tar.xz or .zip file. Returns their names."""
    added = []
    with tempfile.TemporaryDirectory() as temp:
        _unpack(archive, temp)
        for folder, subfolders, _files in os.walk(temp):
            if 'cursors' not in subfolders and 'cursors_scalable' not in subfolders:
                continue
            subfolders.clear()
            title = os.path.basename(folder)
            if folder == temp:
                title = os.path.basename(archive).split('.')[0]
            name = _free_name(title)
            target = os.path.join(user_icons(), name)
            shutil.copytree(folder, target, symlinks=True)
            os.makedirs(os.path.join(target, 'cursors'), exist_ok=True)
            if not os.path.isdir(os.path.join(target, 'cursors_scalable')):
                _make_scalable(target)
            if not os.path.isfile(os.path.join(target, 'cursors_scalable', 'default', 'metadata.json')):
                shutil.rmtree(target)
                continue
            _index(target, name)
            added.append(name)
    if not added:
        raise ValueError('No pointer theme was found in this file.')
    return added


# ---------------------------------------------------------------- one picture
def _trimmed(picture):
    """The picture without its empty edges, at most 96 pixels, so the tip is at its corner."""
    pixbuf = GdkPixbuf.Pixbuf.new_from_file_at_scale(picture, 512, 512, True)
    if not pixbuf.get_has_alpha():
        return pixbuf
    pixels, width, height, stride = pixbuf.get_pixels(), pixbuf.get_width(), pixbuf.get_height(), pixbuf.get_rowstride()
    xs = [x for x in range(width) if any(pixels[y * stride + x * 4 + 3] > 8 for y in range(height))]
    ys = [y for y in range(height) if any(pixels[y * stride + x * 4 + 3] > 8 for x in range(width))]
    if not xs:
        raise ValueError('The picture is completely transparent.')
    return pixbuf.new_subpixbuf(xs[0], ys[0], xs[-1] - xs[0] + 1, ys[-1] - ys[0] + 1)


def _fit(pixbuf, longest):
    """Scaled so the longer side is `longest`, on a plain RGBA canvas of its own size."""
    scale = longest / max(pixbuf.get_width(), pixbuf.get_height())
    width, height = max(1, round(pixbuf.get_width() * scale)), max(1, round(pixbuf.get_height() * scale))
    small = pixbuf.scale_simple(width, height, GdkPixbuf.InterpType.BILINEAR)
    if not small.get_has_alpha():
        small = small.add_alpha(False, 0, 0, 0)
    pixels, stride = small.get_pixels(), small.get_rowstride()
    rgba = b''.join(pixels[y * stride:y * stride + width * 4] for y in range(height))
    return width, height, rgba


def _write_xcursor(path, pixbuf, hot):
    chunks = []
    for size in SIZES:
        width, height, rgba = _fit(pixbuf, size)
        pixels = bytearray(rgba)
        for p in range(0, len(pixels), 4):
            r, g, b, a = pixels[p:p + 4]
            pixels[p:p + 4] = (b * a // 255, g * a // 255, r * a // 255, a)
        x, y = min(width - 1, int(hot[0] * width)), min(height - 1, int(hot[1] * height))
        chunks.append((size, struct.pack('<9I', 36, 0xfffd0002, size, 1, width, height, x, y, 0) + bytes(pixels)))
    toc, position = b'', 16 + 12 * len(chunks)
    for size, chunk in chunks:
        toc += struct.pack('<III', 0xfffd0002, size, position)
        position += len(chunk)
    with open(path, 'wb') as f:
        f.write(b'Xcur' + struct.pack('<III', 16, 0x10000, len(chunks)) + toc + b''.join(c for _s, c in chunks))


# where the clicking point is, as a share of width and height
HOTSPOTS = {'Top left': (0.0, 0.0), 'Top middle': (0.5, 0.0), 'Centre': (0.5, 0.5)}


def from_picture(picture, hotspot='Top left'):
    """A theme whose arrow is this picture; the other shapes are Glint's. Returns its name."""
    pixbuf = _trimmed(picture)
    hot = HOTSPOTS[hotspot]
    name = _free_name(os.path.splitext(os.path.basename(picture))[0])
    target = os.path.join(user_icons(), name)
    if os.path.isdir(BASE_THEME):
        shutil.copytree(BASE_THEME, target, symlinks=True)
    os.makedirs(os.path.join(target, 'cursors'), exist_ok=True)
    width, height, rgba = _fit(pixbuf, 96)
    shutil.rmtree(os.path.join(target, 'cursors_scalable', 'default'), ignore_errors=True)
    # the longer side is as big as a normal pointer at the chosen size (30 pixels at size 24)
    _write_shape(os.path.join(target, 'cursors_scalable', 'default'),
                 [(_png(width, height, rgba), width, height, hot[0] * (width - 1), hot[1] * (height - 1), 77, 0)])
    default = os.path.join(target, 'cursors', 'default')
    if os.path.islink(default):
        os.remove(default)
    _write_xcursor(default, pixbuf, hot)
    for other in NAMES['default']:
        link = os.path.join(target, 'cursors', other)
        if os.path.lexists(link):
            os.remove(link)
        os.symlink('default', link)
    _index(target, name)
    return name
