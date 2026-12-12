#!/usr/bin/env python3
"""
Build AV-WS-Bridge binaries and installable packages.

The AV-WS-Bridge is a static Go binary. This script cross-compiles the
supported targets and wraps the Linux builds in Debian and RPM packages while
producing portable ZIPs for Windows and macOS.

Examples:
  python3 packaging/av-ws-bridge/build.py
  python3 packaging/av-ws-bridge/build.py --format deb
  python3 packaging/av-ws-bridge/build.py --no-build --version 0.10.7
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import tarfile
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CLIENT = ROOT / "clients" / "av-ws-bridge"
ASSETS = ROOT / "packaging" / "av-ws-bridge"
DOCS = ROOT / "docs" / "26-av-ws-bridge.md"
DEFAULT_OUTPUT = ROOT / "dist" / "av-ws-bridge"
PACKAGE = "av-ws-bridge"

TARGETS = {
    "linux-amd64": {
        "goos": "linux",
        "goarch": "amd64",
        "binary": "av-ws-bridge",
        "deb_arch": "amd64",
        "rpm_arch": "x86_64",
    },
    "linux-arm64": {
        "goos": "linux",
        "goarch": "arm64",
        "binary": "av-ws-bridge",
        "deb_arch": "arm64",
        "rpm_arch": "aarch64",
    },
    "windows-amd64": {
        "goos": "windows",
        "goarch": "amd64",
        "binary": "av-ws-bridge.exe",
    },
    "darwin-arm64": {
        "goos": "darwin",
        "goarch": "arm64",
        "binary": "av-ws-bridge",
    },
    "darwin-amd64": {
        "goos": "darwin",
        "goarch": "amd64",
        "binary": "av-ws-bridge",
    },
}

LINUX_TARGETS = ("linux-amd64", "linux-arm64")
RPM_TARGETS = ("linux-amd64",)
ZIP_TARGETS = ("windows-amd64", "darwin-arm64", "darwin-amd64")


def run(command: list[str], cwd: Path | None = None, env: dict[str, str] | None = None) -> None:
    print("+ " + " ".join(str(part) for part in command))
    subprocess.run(command, cwd=cwd or ROOT, env=env, check=True)


def package_version() -> str:
    data = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    return str(data.get("version") or "0.0.0")


def source_version() -> str:
    text = (CLIENT / "main.go").read_text(encoding="utf-8")
    match = re.search(r'\bvar\s+version\s*=\s*"([^"]+)"', text)
    return match.group(1) if match else package_version()


def deb_version(value: str) -> str:
    return value.lstrip("v").replace("-", "~")


def rpm_version(value: str) -> str:
    return value.lstrip("v").replace("-", "_")


def binary_name(target: str) -> str:
    return f"{PACKAGE}-{target}"


def output_binary(output: Path, target: str) -> Path:
    spec = TARGETS[target]
    suffix = ".exe" if spec["goos"] == "windows" else ""
    return output / f"{binary_name(target)}{suffix}"


def build_binary(output: Path, target: str, version: str) -> Path:
    spec = TARGETS[target]
    destination = output_binary(output, target)
    env = dict(os.environ)
    env.update({"CGO_ENABLED": "0", "GOOS": spec["goos"], "GOARCH": spec["goarch"]})
    destination.parent.mkdir(parents=True, exist_ok=True)
    run(
        [
            "go",
            "build",
            "-trimpath",
            "-ldflags",
            f"-s -w -X main.version={version}",
            "-o",
            str(destination),
            ".",
        ],
        cwd=CLIENT,
        env=env,
    )
    destination.chmod(0o755)
    return destination


def copy_common(stage: Path) -> None:
    stage.mkdir(parents=True, exist_ok=True)
    shutil.copy2(ASSETS / "av-ws-bridge.desktop", stage / "av-ws-bridge.desktop")
    shutil.copy2(ASSETS / "av-ws-bridge-autostart.desktop", stage / "av-ws-bridge-autostart.desktop")
    shutil.copy2(ASSETS / "av-ws-bridge.svg", stage / "av-ws-bridge.svg")
    shutil.copy2(ASSETS / "config.example.json", stage / "config.example.json")
    shutil.copy2(DOCS, stage / "README.md")


def build_deb(
    work: Path,
    output: Path,
    target: str,
    binary: Path,
    version: str,
) -> Path:
    spec = TARGETS[target]
    stage = work / f"deb-{spec['deb_arch']}"
    root = stage / "root"
    install = root
    (install / "usr/bin").mkdir(parents=True)
    (install / "usr/share/applications").mkdir(parents=True)
    (install / "usr/share/icons/hicolor/scalable/apps").mkdir(parents=True)
    (install / "etc/xdg/autostart").mkdir(parents=True)
    (install / "usr/share/doc/av-ws-bridge").mkdir(parents=True)

    shutil.copy2(binary, install / "usr/bin/av-ws-bridge")
    (install / "usr/bin/av-ws-bridge").chmod(0o755)
    shutil.copy2(ASSETS / "av-ws-bridge.desktop", install / "usr/share/applications/av-ws-bridge.desktop")
    shutil.copy2(
        ASSETS / "av-ws-bridge.svg",
        install / "usr/share/icons/hicolor/scalable/apps/av-ws-bridge.svg",
    )
    shutil.copy2(
        ASSETS / "av-ws-bridge-autostart.desktop",
        install / "etc/xdg/autostart/av-ws-bridge.desktop",
    )
    shutil.copy2(DOCS, install / "usr/share/doc/av-ws-bridge/README.md")
    shutil.copy2(
        ASSETS / "config.example.json",
        install / "usr/share/doc/av-ws-bridge/config.example.json",
    )
    for path in install.rglob("*"):
        if path.is_dir():
            path.chmod(0o755)
        elif path.name == "av-ws-bridge":
            path.chmod(0o755)
        else:
            path.chmod(0o644)

    installed_size = sum(
        path.stat().st_size for path in install.rglob("*") if path.is_file()
    ) // 1024
    debian = root / "DEBIAN"
    debian.mkdir()
    control = f"""Package: {PACKAGE}
Version: {deb_version(version)}
Section: sound
Priority: optional
Architecture: {spec["deb_arch"]}
Installed-Size: {installed_size}
Maintainer: Service Maestro <phedders@users.noreply.github.com>
Homepage: https://github.com/phedders/ServiceMaestro
Suggests: pipewire-bin, alsa-utils, bluez
Description: WebSocket and MIDI bridge for AV hardware
 AV-WS-Bridge exposes a WebSocket API for Service Maestro and connects to
 MIDI-controlled vision mixers, audio desks and controllers such as the
 Roland V-1HD, Behringer X32/M32 and generic MIDI foot pedals.
"""
    (debian / "control").write_text(control, encoding="utf-8")
    (debian / "conffiles").write_text("/etc/xdg/autostart/av-ws-bridge.desktop\n", encoding="utf-8")
    md5 = subprocess.run(
        "find usr etc -type f -print0 | sort -z | xargs -0 md5sum",
        cwd=root,
        shell=True,
        check=True,
        capture_output=True,
        text=True,
    ).stdout
    (debian / "md5sums").write_text(md5, encoding="utf-8")
    for path in (debian / "control", debian / "conffiles", debian / "md5sums"):
        path.chmod(0o644)

    package = output / f"{PACKAGE}_{deb_version(version)}_{spec['deb_arch']}.deb"
    run(["dpkg-deb", "--root-owner-group", "--build", str(root), str(package)])
    return package


def build_rpm(
    work: Path,
    output: Path,
    target: str,
    binary: Path,
    version: str,
) -> Path:
    spec = TARGETS[target]
    rpmtop = work / f"rpm-{spec['rpm_arch']}"
    for name in ("BUILD", "BUILDROOT", "RPMS", "SOURCES", "SPECS", "SRPMS"):
        (rpmtop / name).mkdir(parents=True, exist_ok=True)

    source_root = work / f"source-{spec['rpm_arch']}" / f"{PACKAGE}-{version}"
    if source_root.exists():
        shutil.rmtree(source_root)
    source_root.mkdir(parents=True)
    shutil.copy2(binary, source_root / "av-ws-bridge")
    source_root.joinpath("av-ws-bridge").chmod(0o755)
    copy_common(source_root)

    source_tar = rpmtop / "SOURCES" / f"{PACKAGE}-{version}.tar.gz"
    with tarfile.open(source_tar, "w:gz") as tar:
        tar.add(source_root, arcname=f"{PACKAGE}-{version}")

    rpmver = rpm_version(version)
    spec_text = f"""Name:           {PACKAGE}
Version:        {rpmver}
Release:        1
Summary:        WebSocket and MIDI bridge for AV hardware
License:        Proprietary
URL:            https://github.com/phedders/ServiceMaestro
Source0:        %{{name}}-%{{version}}.tar.gz
BuildArch:      {spec["rpm_arch"]}
AutoReqProv:    no

Recommends:     pipewire-bin
Recommends:     alsa-utils
Recommends:     bluez

%global debug_package %{{nil}}
%global __strip /bin/true

%description
AV-WS-Bridge exposes a WebSocket API for Service Maestro and connects to
MIDI-controlled vision mixers, audio desks and controllers such as the
Roland V-1HD, Behringer X32/M32 and generic MIDI foot pedals.

%prep
%setup -q

%build
# A prebuilt static binary is supplied in the source archive.

%install
rm -rf %{{buildroot}}
install -d %{{buildroot}}%{{_bindir}}
install -m 0755 av-ws-bridge %{{buildroot}}%{{_bindir}}/av-ws-bridge
install -d %{{buildroot}}%{{_datadir}}/applications
install -m 0644 av-ws-bridge.desktop %{{buildroot}}%{{_datadir}}/applications/av-ws-bridge.desktop
install -d %{{buildroot}}%{{_datadir}}/icons/hicolor/scalable/apps
install -m 0644 av-ws-bridge.svg %{{buildroot}}%{{_datadir}}/icons/hicolor/scalable/apps/av-ws-bridge.svg
install -d %{{buildroot}}%{{_sysconfdir}}/xdg/autostart
install -m 0644 av-ws-bridge-autostart.desktop %{{buildroot}}%{{_sysconfdir}}/xdg/autostart/av-ws-bridge.desktop
install -d %{{buildroot}}%{{_docdir}}/{PACKAGE}
install -m 0644 README.md %{{buildroot}}%{{_docdir}}/{PACKAGE}/README.md
install -m 0644 config.example.json %{{buildroot}}%{{_docdir}}/{PACKAGE}/config.example.json

%files
%{{_bindir}}/av-ws-bridge
%{{_datadir}}/applications/av-ws-bridge.desktop
%{{_datadir}}/icons/hicolor/scalable/apps/av-ws-bridge.svg
%config(noreplace) %{{_sysconfdir}}/xdg/autostart/av-ws-bridge.desktop
%dir %{{_docdir}}/{PACKAGE}
%{{_docdir}}/{PACKAGE}/README.md
%{{_docdir}}/{PACKAGE}/config.example.json
"""
    spec_path = rpmtop / "SPECS" / f"{PACKAGE}.spec"
    spec_path.write_text(spec_text, encoding="utf-8")

    run(
        [
            "rpmbuild",
            "--target",
            spec["rpm_arch"],
            "--define",
            f"_topdir {rpmtop}",
            "-bb",
            str(spec_path),
        ]
    )
    binary_rpm = next((rpmtop / "RPMS" / spec["rpm_arch"]).glob("*.rpm"))
    destination = output / binary_rpm.name
    shutil.copy2(binary_rpm, destination)
    return destination


def build_zip(
    work: Path,
    output: Path,
    target: str,
    binary: Path,
    version: str,
) -> Path:
    spec = TARGETS[target]
    platform = target.replace("darwin-", "macos-")
    archive = output / f"AV-WS-Bridge-{version}-{platform}.zip"
    stage = work / f"zip-{target}"
    if stage.exists():
        shutil.rmtree(stage)
    stage.mkdir(parents=True)
    shutil.copy2(binary, stage / spec["binary"])
    (stage / spec["binary"]).chmod(0o755)
    shutil.copy2(ASSETS / "config.example.json", stage / "config.example.json")
    shutil.copy2(DOCS, stage / "README.md")

    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for path in sorted(stage.iterdir()):
            mode = 0o755 if path.name == spec["binary"] else 0o644
            info = zipfile.ZipInfo(path.name)
            info.external_attr = (mode & 0xFFFF) << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            zf.writestr(info, path.read_bytes())
    return archive


def write_checksums(output: Path, files: list[Path], version: str) -> Path:
    checksum = output / f"AV-WS-Bridge-{version}-SHA256SUMS"
    lines = []
    for path in sorted(files, key=lambda item: item.name):
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        lines.append(f"{digest}  {path.name}")
    checksum.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return checksum


def main() -> int:
    parser = argparse.ArgumentParser(description="Build AV-WS-Bridge packages")
    parser.add_argument("--version", default=os.environ.get("VERSION"), help="Package version")
    parser.add_argument("--output-dir", default=str(DEFAULT_OUTPUT))
    parser.add_argument(
        "--format",
        choices=["all", "binaries", "deb", "rpm", "zip"],
        default="all",
        help="Package format to build",
    )
    parser.add_argument("--no-build", action="store_true", help="Reuse existing binaries")
    parser.add_argument("--keep-work", action="store_true", help="Keep the staging folder")
    args = parser.parse_args()

    version = (args.version or source_version() or package_version()).lstrip("v")
    output = Path(args.output_dir).resolve()
    output.mkdir(parents=True, exist_ok=True)

    formats = {args.format} if args.format != "all" else {"binaries", "deb", "rpm", "zip"}
    targets: list[str] = []
    if formats & {"binaries", "deb", "rpm"}:
        targets.extend(LINUX_TARGETS)
    if formats & {"binaries", "zip"}:
        targets.extend(ZIP_TARGETS)
    # Preserve order and remove duplicates.
    targets = list(dict.fromkeys(targets))

    binaries: dict[str, Path] = {}
    for target in targets:
        existing = output_binary(output, target)
        if args.no_build:
            if not existing.exists():
                raise SystemExit(f"Missing existing binary {existing}; run without --no-build")
            binaries[target] = existing
        else:
            binaries[target] = build_binary(output, target, version)

    work = Path(tempfile.mkdtemp(prefix="av-ws-bridge-package-"))
    print(f"Staging in {work}")
    packages: list[Path] = []
    try:
        if "deb" in formats:
            for target in LINUX_TARGETS:
                packages.append(build_deb(work, output, target, binaries[target], version))
        if "rpm" in formats:
            for target in RPM_TARGETS:
                packages.append(build_rpm(work, output, target, binaries[target], version))
        if "zip" in formats:
            for target in ZIP_TARGETS:
                packages.append(build_zip(work, output, target, binaries[target], version))
        checksum_files = list(binaries.values()) + packages
        if checksum_files:
            packages.append(write_checksums(output, checksum_files, version))
        print("\nBuilt:")
        for package in packages:
            print(f"  {package} ({package.stat().st_size / (1024 * 1024):.1f} MiB)")
        return 0
    finally:
        if args.keep_work:
            print(f"Keeping staging folder: {work}")
        else:
            shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    raise SystemExit(main())
