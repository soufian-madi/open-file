"""Prepare one anonymous, read-only image snapshot for the preview pane."""

import fcntl
import json
import os
import resource
import signal
import stat
import sys


def limit(which, value):
    resource.setrlimit(which, (value, value))


def cancel(*_):
    # Unwind subprocess.run so it kills and reaps a pending renderer.
    raise SystemExit(1)


def render_svg(data, fd):
    import subprocess

    # No filename or base URI: librsvg cannot resolve local references.
    # Refuse compressed input even if it was named .svg.
    if data.startswith(b"\x1f\x8b"):
        cancel()
    limit(resource.RLIMIT_FSIZE, 2 << 20)
    try:
        subprocess.run(
            ["/usr/bin/rsvg-convert", "-a", "-w", "640", "-h", "640"],
            input=data, stdout=fd, stderr=subprocess.DEVNULL, timeout=2, check=True,
            env={**os.environ, "RAYON_NUM_THREADS": "1"},
        )
    except subprocess.SubprocessError:
        cancel()
    header = os.pread(fd, 24, 0)
    if (len(header) != 24 or not header.startswith(b"\x89PNG\r\n\x1a\n")
            or header[12:16] != b"IHDR"
            or not all(0 < int.from_bytes(header[i:i+4], "big") <= 640 for i in (16, 20))):
        cancel()


def raster(data):
    # Exclude XML even behind a misleading signature (including UTF-16/32).
    if b"<svg" in data[:4096].replace(b"\0", b"").lower():
        return False
    return (data.startswith((
        b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff", b"GIF87a", b"GIF89a", b"BM",
        b"II*\0", b"MM\0*", b"icns",
        b"P1", b"P2", b"P3", b"P4", b"P5", b"P6", b"#define ", b"/* XPM */",
        b"\0\0",  # ICO, CUR, WBMP type 0
    )) or (data.startswith(b"RIFF") and data[8:12] == b"WEBP"))


def snapshot(path):
    vector = path.lower().endswith(".svg")
    maximum = (2 if vector else 32) << 20
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NONBLOCK), "rb") as source:
        info = os.fstat(source.fileno())
        if not stat.S_ISREG(info.st_mode) or not 0 < info.st_size <= maximum:
            cancel()
        data = source.read(maximum + 1)
        if len(data) != info.st_size:
            cancel()

    fd = os.memfd_create("open-file-preview", os.MFD_CLOEXEC | os.MFD_ALLOW_SEALING)
    if vector:
        render_svg(data, fd)
    else:
        # Qt sniffs content even with a raster extension. Check the bytes it
        # will actually read, never a pathname it could reopen after a swap.
        if not raster(data) or os.write(fd, data) != len(data):
            cancel()
    fcntl.fcntl(fd, fcntl.F_ADD_SEALS,
                fcntl.F_SEAL_WRITE | fcntl.F_SEAL_SHRINK | fcntl.F_SEAL_GROW | fcntl.F_SEAL_SEAL)
    return fd


def main():
    limit(resource.RLIMIT_CORE, 0)
    limit(resource.RLIMIT_AS, 256 << 20)
    limit(resource.RLIMIT_CPU, 2)
    signal.signal(signal.SIGTERM, cancel)
    signal.signal(signal.SIGALRM, cancel)
    signal.alarm(3)
    path = json.loads(sys.stdin.buffer.readline(32768))
    if not isinstance(path, str) or not path.startswith("/"):
        cancel()
    fd = snapshot(path)
    signal.alarm(0)
    # Hold the sealed file only while selected. Closing stdin also releases
    # it if the shell disappears. Only the descriptor number goes to QML.
    print(fd, flush=True)
    sys.stdin.buffer.read(1)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, MemoryError):
        sys.exit(1)
