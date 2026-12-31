"""Run on the destination from a protected script location. Preview unless --apply."""
import argparse
import datetime as dt
import hashlib
import re
from pathlib import Path

FORMAT = "%Y%m%dT%H%M%SZ"
REQUIRED = {"server.arcavin", "database.arcavin", "SHA256SUMS"}
FULL = REQUIRED | {"agent.arcavin"}


def select(runs, now):
    keep = set()
    for key, count in ((lambda t: t.date(), 14),
                       (lambda t: t.isocalendar()[:2], 8),
                       (lambda t: (t.year, t.month), 12)):
        seen = set()
        for stamp in sorted(runs, reverse=True):
            period = key(stamp)
            if period not in seen and len(seen) < count:
                keep.add(stamp)
                seen.add(period)
    return keep | {t for t in runs if now - t <= dt.timedelta(hours=24)}


def inspect_set(folder):
    entries = list(folder.iterdir())
    names = {p.name for p in entries}
    if names not in (REQUIRED, FULL):
        raise ValueError("Unexpected or incomplete set " + folder.name)
    if any(p.is_symlink() or not p.is_file() for p in entries):
        raise ValueError("Unexpected file type in " + folder.name)
    return names


def verify(folder):
    names = inspect_set(folder)
    manifest = folder / "SHA256SUMS"
    if manifest.stat().st_size > 1024:
        raise ValueError("Oversized manifest")
    lines = manifest.read_text().splitlines()
    hashes = {name: digest for digest, name in (line.split() for line in lines)}
    if set(hashes) != names - {"SHA256SUMS"} or len(lines) != len(hashes):
        raise ValueError("Manifest mismatch")
    for name, expected in hashes.items():
        digest = hashlib.sha256()
        with (folder / name).open("rb") as stream:
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(block)
        if digest.hexdigest() != expected:
            raise ValueError("Checksum mismatch in " + folder.name)
    return names


def run(root, now, apply):
    if root.is_symlink() or root.resolve() != root:
        raise ValueError("Use the canonical backup directory")
    runs = {}
    for folder in root.iterdir():
        if not re.fullmatch(r"[0-9]{8}T[0-9]{6}Z", folder.name):
            continue
        stamp = dt.datetime.strptime(folder.name, FORMAT)
        if stamp > now or folder.is_symlink() or not folder.is_dir():
            raise ValueError("Unexpected entry " + folder.name)
        if now - stamp < dt.timedelta(minutes=10):
            continue
        inspect_set(folder)
        runs[stamp] = folder
    if not runs or now - max(runs) > dt.timedelta(hours=8):
        raise RuntimeError("No recent backup within eight hours")
    if verify(runs[max(runs)]) != FULL:
        raise RuntimeError("Latest backup lacks agent configuration")
    keep = select(runs, now)
    for stamp in sorted(set(runs) - keep):
        folder = runs[stamp]
        names = verify(folder)
        print("Expire" if apply else "Would expire", folder.name)
        if apply:
            for name in sorted(names):
                (folder / name).unlink()
            folder.rmdir()
    print("Latest verified", max(runs).strftime(FORMAT), "retained", len(keep))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("folder", type=Path)
    args = parser.parse_args()
    run(args.folder, dt.datetime.now(dt.timezone.utc).replace(tzinfo=None), args.apply)
