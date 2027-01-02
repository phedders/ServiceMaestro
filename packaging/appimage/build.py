#!/usr/bin/env python3
"""
Build AppImages for Service Maestro components.

Components:
  desktop       portable desktop launcher (Linux x64)
  server        portable server using the bundled Node runtime
  cli           portable `sm` command
  av-ws-bridge  AV-WS-Bridge tray/background bridge
  streamer      optional NDI/OBS Teleport streamer

AppImages are built from the normal dist packages, so run the corresponding
package targets first (or use `make appimages`). The appimagetool binary is
downloaded into dist/cache on first use.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import stat
import subprocess
import tarfile
import tempfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / "dist"
CACHE = DIST / "cache"
OUTPUT = DIST / "appimage"
APPIMAGETOOL_URL = (
    "https://github.com/AppImage/appimagetool/releases/download/continuous/"
    "appimagetool-x86_64.AppImage"
)
ICON = ROOT / "packages" / "control" / "public" / "icon.svg"
ICON_PNG = ROOT / "packaging" / "appimage" / "icon.png"
AV_BRIDGE_ICON = ROOT / "packaging" / "av-ws-bridge" / "av-ws-bridge.svg"
AV_BRIDGE_ICON_PNG = ROOT / "packaging" / "appimage" / "av-ws-bridge.png"
COMPONENTS = ("desktop", "server", "cli", "av-ws-bridge", "streamer")


def version() -> str:
    data = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    return str(data.get("version") or "0.0.0")


def run(command: list[str], cwd: Path | None = None, env: dict[str, str] | None = None) -> None:
    print("+ " + " ".join(str(part) for part in command))
    subprocess.run(command, cwd=cwd or ROOT, env=env, check=True)


def ensure_appimagetool() -> Path:
    configured = os.environ.get("APPIMAGETOOL")
    if configured:
        tool = Path(configured).resolve()
        if not tool.exists():
            raise SystemExit(f"APPIMAGETOOL does not exist: {tool}")
        return tool
    CACHE.mkdir(parents=True, exist_ok=True)
    tool = CACHE / "appimagetool-x86_64.AppImage"
    if not tool.exists() or tool.stat().st_size == 0:
        print(f"Downloading {APPIMAGETOOL_URL}")
        temporary = tool.with_suffix(".part")
        with urllib.request.urlopen(APPIMAGETOOL_URL, timeout=120) as response, temporary.open("wb") as out:
            shutil.copyfileobj(response, out)
        temporary.replace(tool)
    tool.chmod(tool.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    return tool


def write(path: Path, text: str, mode: int = 0o644) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    path.chmod(mode)


def install_icon(
    appdir: Path,
    name: str,
    png_icon: Path,
    svg_icon: Path | None = None,
) -> None:
    if not png_icon.exists():
        raise SystemExit(f"Missing PNG icon {png_icon}")
    # AppImage tooling requires a valid .DirIcon and a top-level PNG named
    # after Icon= in the desktop entry so the icon can be resolved externally.
    destination = appdir / f"{name}.png"
    destination.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(png_icon, destination)
    destination.chmod(0o644)
    dir_icon = appdir / ".DirIcon"
    shutil.copy2(png_icon, dir_icon)
    dir_icon.chmod(0o644)
    share_png = (
        appdir / "usr" / "share" / "icons" / "hicolor" / "256x256" / "apps" / f"{name}.png"
    )
    share_png.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(png_icon, share_png)
    share_png.chmod(0o644)
    if svg_icon and svg_icon.exists():
        share_svg = (
            appdir
            / "usr"
            / "share"
            / "icons"
            / "hicolor"
            / "scalable"
            / "apps"
            / f"{name}.svg"
        )
        share_svg.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(svg_icon, share_svg)
        share_svg.chmod(0o644)


def install_desktop(
    appdir: Path,
    name: str,
    display_name: str,
    exec_name: str,
    comment: str,
    terminal: bool = False,
    categories: str = "AudioVideo;Audio;",
) -> None:
    entry = f"""[Desktop Entry]
Type=Application
Name={display_name}
Exec={exec_name}
Icon={name}
Comment={comment}
Terminal={'true' if terminal else 'false'}
Categories={categories}
"""
    write(appdir / f"{name}.desktop", entry)
    write(appdir / "usr" / "share" / "applications" / f"{name}.desktop", entry)


def dpkg_extract(package: Path, destination: Path) -> None:
    if not package.exists():
        raise SystemExit(f"Missing package {package}; build the normal packages first")
    destination.mkdir(parents=True, exist_ok=True)
    run(["dpkg-deb", "-x", str(package), str(destination)])


def package_name(prefix: str, package_version: str, arch: str = "amd64") -> Path:
    return DIST / prefix / f"{prefix}_{package_version}_{arch}.deb"


def make_appimage(appdir: Path, output: Path, arch: str = "x86_64") -> Path:
    tool = ensure_appimagetool()
    output.parent.mkdir(parents=True, exist_ok=True)
    if output.exists():
        output.unlink()
    env = dict(os.environ)
    env["ARCH"] = arch
    run(
        [
            str(tool),
            "--appimage-extract-and-run",
            "--no-appstream",
            str(appdir),
            str(output),
        ],
        env=env,
    )
    output.chmod(0o755)
    return output


def extract_linux_desktop(work: Path, package_version: str) -> Path:
    archive = DIST / "desktop" / "ServiceMaestro-linux-x64.tar.gz"
    if not archive.exists():
        run(["python3", "packaging/desktop/build.py", "--target", "linux-x64"])
    target = work / "desktop"
    target.mkdir()
    with tarfile.open(archive, "r:gz") as tar:
        tar.extractall(target, filter="data")
    roots = [entry for entry in target.iterdir() if entry.is_dir()]
    if len(roots) != 1:
        raise SystemExit(f"Unexpected desktop archive layout in {archive}")
    return roots[0]


def build_desktop(work: Path, package_version: str) -> Path:
    source = extract_linux_desktop(work, package_version)
    appdir = work / "AppDir-desktop"
    appdir.mkdir()
    for entry in source.iterdir():
        destination = appdir / entry.name
        if entry.is_dir():
            shutil.copytree(entry, destination)
        else:
            shutil.copy2(entry, destination)
    install_icon(appdir, "service-maestro", ICON_PNG, ICON)
    install_desktop(
        appdir,
        "service-maestro",
        "Service Maestro",
        "ServiceMaestro",
        "Lyrics, Bible passages and service visuals",
    )
    write(appdir / "AppRun", '#!/bin/sh\nset -eu\nexec "$APPDIR/ServiceMaestro" "$@"\n', 0o755)
    return make_appimage(
        appdir,
        OUTPUT / f"ServiceMaestro-{package_version}-x86_64.AppImage",
    )


def build_server(work: Path, package_version: str) -> Path:
    appdir = work / "AppDir-server"
    dpkg_extract(
        DIST
        / "server"
        / f"service-maestro-server_{package_version}_amd64.deb",
        appdir,
    )
    env_file = appdir / "etc" / "service-maestro" / "service-maestro.env"
    if env_file.exists():
        env_file.chmod(0o644)
    install_icon(appdir, "service-maestro-server", ICON_PNG, ICON)
    install_desktop(
        appdir,
        "service-maestro-server",
        "Service Maestro Server",
        "service-maestro-server",
        "Self-hosted church service presentation server",
        terminal=True,
        categories="Network;",
    )
    write(
        appdir / "AppRun",
        """#!/bin/sh
set -eu
DATA="${SM_DATA_DIR:-${XDG_DATA_HOME:-$HOME/.local/share}/service-maestro}"
mkdir -p "$DATA"
export SM_DATA_DIR="$DATA"
exec "$APPDIR/usr/lib/service-maestro/runtime/node" \\
  "$APPDIR/usr/lib/service-maestro/app/packages/server/dist/index.js" "$@"
""",
        0o755,
    )
    return make_appimage(
        appdir,
        OUTPUT / f"service-maestro-server-{package_version}-x86_64.AppImage",
    )


def build_cli(work: Path, package_version: str) -> Path:
    appdir = work / "AppDir-cli"
    dpkg_extract(DIST / f"service-maestro-cli_{package_version}_all.deb", appdir)
    install_icon(appdir, "service-maestro-cli", ICON_PNG, ICON)
    install_desktop(
        appdir,
        "service-maestro-cli",
        "Service Maestro CLI",
        "sm",
        "Command-line client for Service Maestro",
        terminal=True,
        categories="Utility;",
    )
    write(
        appdir / "AppRun",
        """#!/bin/sh
set -eu
exec python3 "$APPDIR/usr/bin/sm" "$@"
""",
        0o755,
    )
    return make_appimage(
        appdir,
        OUTPUT / f"service-maestro-cli-{package_version}-x86_64.AppImage",
    )


def build_av_bridge(work: Path, package_version: str) -> Path:
    appdir = work / "AppDir-av-ws-bridge"
    dpkg_extract(
        package_name("av-ws-bridge", package_version),
        appdir,
    )
    install_icon(appdir, "av-ws-bridge", AV_BRIDGE_ICON_PNG, AV_BRIDGE_ICON)
    install_desktop(
        appdir,
        "av-ws-bridge",
        "AV-WS-Bridge",
        "av-ws-bridge",
        "WebSocket and MIDI bridge for AV hardware",
        categories="AudioVideo;Audio;",
    )
    write(
        appdir / "AppRun",
        '#!/bin/sh\nset -eu\nexec "$APPDIR/usr/bin/av-ws-bridge" "$@"\n',
        0o755,
    )
    return make_appimage(
        appdir,
        OUTPUT / f"AV-WS-Bridge-{package_version}-x86_64.AppImage",
    )


def build_streamer(work: Path, package_version: str) -> Path:
    binary = DIST / "streamer" / "service-maestro-streamer"
    if not binary.exists():
        run(["make", "streamer"])
    appdir = work / "AppDir-streamer"
    (appdir / "usr" / "bin").mkdir(parents=True)
    shutil.copy2(binary, appdir / "usr" / "bin" / "service-maestro-streamer")
    (appdir / "usr" / "bin" / "service-maestro-streamer").chmod(0o755)
    install_icon(appdir, "service-maestro-streamer", ICON_PNG, ICON)
    install_desktop(
        appdir,
        "service-maestro-streamer",
        "Service Maestro Streamer",
        "service-maestro-streamer",
        "NDI and OBS Teleport output companion",
        terminal=True,
        categories="AudioVideo;",
    )
    write(
        appdir / "AppRun",
        '#!/bin/sh\nset -eu\nexec "$APPDIR/usr/bin/service-maestro-streamer" "$@"\n',
        0o755,
    )
    return make_appimage(
        appdir,
        OUTPUT / f"service-maestro-streamer-{package_version}-x86_64.AppImage",
    )


BUILDERS = {
    "desktop": build_desktop,
    "server": build_server,
    "cli": build_cli,
    "av-ws-bridge": build_av_bridge,
    "streamer": build_streamer,
}


def main() -> int:
    global OUTPUT
    parser = argparse.ArgumentParser(description="Build Service Maestro AppImages")
    parser.add_argument("--component", action="append", choices=[*COMPONENTS, "all"])
    parser.add_argument("--version", default=version())
    parser.add_argument("--output-dir", default=str(OUTPUT))
    parser.add_argument("--keep-work", action="store_true")
    args = parser.parse_args()

    OUTPUT = Path(args.output_dir).resolve()
    OUTPUT.mkdir(parents=True, exist_ok=True)
    selected = args.component or ["all"]
    if "all" in selected:
        selected = list(COMPONENTS)

    work = Path(tempfile.mkdtemp(prefix="sm-appimages-"))
    built: list[Path] = []
    try:
        for component in selected:
            print(f"\n=== {component} ===")
            built.append(BUILDERS[component](work, args.version))
        print("\nBuilt:")
        for path in built:
            print(f"  {path} ({path.stat().st_size / (1024 * 1024):.1f} MiB)")
        return 0
    finally:
        if args.keep_work:
            print(f"Keeping work folder: {work}")
        else:
            shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
