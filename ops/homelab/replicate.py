"""Copy sealed backup sets to an existing SMB folder. Never replace or delete remote files."""
import hashlib
import json
import ntpath
import re
import shutil
import sys
from pathlib import Path

import smbclient

CONFIG = Path.home() / ".config/arcavin"
CHUNK = 1024 * 1024


def transfer(action, local, destination=None):
    config = json.loads((CONFIG / "nas.json").read_text())
    secret = CONFIG / "nas.password"
    if secret.is_symlink() or secret.stat().st_mode & 0o077:
        raise PermissionError("Expected private NAS credential file")
    host = config["host"]
    parts = [host, config["share"], config["folder"]]
    if not all(re.fullmatch(r"[A-Za-z0-9_-][A-Za-z0-9_.-]*", p) for p in parts):
        raise ValueError("Invalid NAS path")
    if not re.fullmatch(r"[0-9]{8}T[0-9]{6}Z", local.name):
        raise ValueError("Invalid backup ID")
    remote = "\\\\" + "\\".join(parts + [local.name])
    smbclient.register_session(host, username=config["user"], password=secret.read_text(),
                               encrypt=True, require_signing=True, connection_timeout=20)
    files = ["database.arcavin", "server.arcavin"]
    if (local / "agent.arcavin").exists():
        files.append("agent.arcavin")
    expected = {}
    for line in (local / "SHA256SUMS").read_text().splitlines():
        digest, name = line.split()
        expected[name] = digest
    if set(expected) != set(files):
        raise ValueError("Unexpected backup manifest")
    expected["SHA256SUMS"] = hashlib.sha256((local / "SHA256SUMS").read_bytes()).hexdigest()
    if action == "upload":
        smbclient.mkdir(remote)
    for name in files + ["SHA256SUMS"]:
        source = local / name
        target = ntpath.join(remote, name)
        if action == "upload":
            with source.open("rb") as src, smbclient.open_file(target, mode="xb") as out:
                shutil.copyfileobj(src, out, CHUNK)
        # Check the returned bytes against mini's manifest, including the remote manifest.
        digest = hashlib.sha256()
        size = source.stat().st_size
        with smbclient.open_file(target, mode="rb") as src:
            with (destination / name).open("xb") if destination else open("/dev/null", "wb") as out:
                while block := src.read(CHUNK):
                    size -= len(block)
                    if size < 0:
                        raise ValueError("Oversized file " + name)
                    digest.update(block)
                    out.write(block)
        if size or digest.hexdigest() != expected[name]:
            raise ValueError("Verification failed for " + name)
    if action == "upload":
        (local / ".replicated").touch(mode=0o600)
    print("Verified remote backup", local.name)


if __name__ == "__main__":
    if sys.argv[1:2] == ["upload"] and len(sys.argv) == 3:
        transfer("upload", Path(sys.argv[2]))
    elif sys.argv[1:2] == ["download"] and len(sys.argv) == 4:
        transfer("download", Path(sys.argv[2]), Path(sys.argv[3]))
    else:
        raise SystemExit("Expected upload SET or download SET DESTINATION")
