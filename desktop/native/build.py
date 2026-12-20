#!/usr/bin/env python3
"""Build the tiny OS-native WebView bridge library for macOS or Windows.
Output is passed to `dyn build desktop --link <file>`.
Linux links GTK 3 and WebKitGTK 4.1 directly from desktop/linux.dyn."""

import argparse
import os
import shlex
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--output",
        required=True,
        help="Output bridge path (macOS: build/libtrackr_webview.dylib, Windows: build/trackr_webview.dll)",
    )
    args = parser.parse_args()

    out = Path(args.output).resolve()
    out.parent.mkdir(parents=True, exist_ok=True)
    cc = shlex.split(os.environ.get("CC", "cc"))

    if sys.platform.startswith("linux"):
        print("desktop/native/build.py: Linux links GTK/WebKitGTK directly; nothing to build.")
        return 0
    if sys.platform == "darwin":
        src = HERE / "webview_macos.m"
        subprocess.run(
            [
                *cc,
                "-dynamiclib",
                "-fobjc-arc",
                "-O2",
                "-Wall",
                "-Wextra",
                "-install_name",
                f"@executable_path/{out.name}",
                str(src),
                "-framework",
                "Cocoa",
                "-framework",
                "WebKit",
                "-o",
                str(out),
            ],
            check=True,
        )
        print(f"built {out}")
        return 0
    if sys.platform == "win32":
        src = HERE / "webview_windows.c"
        implib = out.parent / "libtrackr_webview.dll.a"
        win_cc = shlex.split(os.environ.get("CC", "gcc"))
        subprocess.run(
            [
                *win_cc,
                "-shared",
                "-static-libgcc",
                "-std=c11",
                "-O2",
                "-Wall",
                "-Wextra",
                str(src),
                "-luser32",
                "-lgdi32",
                "-lole32",
                "-lshell32",
                "-luuid",
                f"-Wl,--out-implib,{implib}",
                "-o",
                str(out),
            ],
            check=True,
        )
        print(f"built {out} (implib {implib})")
        return 0

    print(f"unsupported host platform: {sys.platform}", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
