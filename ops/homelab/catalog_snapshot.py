"""Publish a reviewed SQLite series and volume projection for a read-only agent."""
import argparse
import json
import math
import os
import re
import sqlite3
import tempfile
from contextlib import closing
from pathlib import Path

BASE = {
    "Series": {"Id": "INTEGER", "Name": "TEXT", "Pages": "INTEGER"},
    "Volume": {"Id": "INTEGER", "Name": "TEXT", "Pages": "INTEGER", "SeriesId": "INTEGER"},
}


def schema(db):
    result = {}
    for table, required in BASE.items():
        if not db.execute("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?", (table,)).fetchone():
            raise ValueError("Missing source table")
        columns = {r[1]: r[2].upper() for r in db.execute(f"PRAGMA table_xinfo({table})")}
        if any(columns.get(k) != v for k, v in required.items()):
            raise ValueError("Invalid source schema")
        result[table] = columns
    return result


def connect(source):
    db = sqlite3.connect(source.resolve(strict=True).as_uri() + "?mode=ro", uri=True, timeout=3)
    db.executescript("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN;")
    return db


def convert(value, kind):
    if value is None:
        return None
    if kind == "INTEGER" and isinstance(value, int):
        return value
    if kind == "TEXT" and isinstance(value, str) and len(value.encode()) <= 4096 and "\0" not in value:
        return value
    # The integer-key connector accepts text and integers. Use round-trip
    # decimal strings for floating point values instead of truncating them.
    if kind == "REAL" and isinstance(value, float) and math.isfinite(value):
        return repr(value)
    raise ValueError("Invalid catalog value")


def snapshot(source, directory, approved=None):
    source = source.resolve(strict=True)
    target = directory / "catalog.sqlite"
    if source == target.resolve() or target.is_symlink():
        raise ValueError("Unsafe reporting path")
    if target.exists():
        with closing(sqlite3.connect(target.resolve().as_uri() + "?mode=ro", uri=True)) as old:
            if old.execute("PRAGMA application_id").fetchone()[0] != 1381584205:
                raise ValueError("Unrecognized reporting file")
    with closing(connect(source)) as db, tempfile.TemporaryDirectory(dir=directory) as work:
        live = schema(db)
        if approved is not None and live != approved:
            raise ValueError("Review the changed source schema before refreshing")
        temp = Path(work) / target.name
        counts = []
        with closing(sqlite3.connect(temp)) as out:
            out.executescript("PRAGMA application_id=1381584205; PRAGMA foreign_keys=ON;")
            with out:
                for table, required in BASE.items():
                    columns = required if approved is None else {**required, **live[table]}
                    if len(columns) > 100:
                        raise ValueError("Too many columns")
                    definitions = []
                    for name, kind in columns.items():
                        if not re.fullmatch(r"[A-Za-z_][A-Za-z_0-9]{0,62}", name) or kind not in ("TEXT", "INTEGER", "REAL"):
                            raise ValueError("Unsupported source column")
                        sql_type = "INTEGER" if kind == "INTEGER" else "TEXT"
                        suffix = " PRIMARY KEY" if name == "Id" else " NOT NULL" if name in required else ""
                        if name == "SeriesId" and table == "Volume":
                            suffix += " REFERENCES Series(Id)"
                        definitions.append(f'"{name}" {sql_type}{suffix}')
                    out.execute(f"CREATE TABLE {table}({','.join(definitions)})")
                    fields = ",".join(f'"{name}"' for name in columns)
                    placeholders = ",".join("?" for _ in columns)
                    count = 0
                    for row in db.execute(f"SELECT {fields} FROM {table} ORDER BY Id LIMIT 1001"):
                        if None in row[:len(required)] or not isinstance(row[2], int) or row[2] < 0:
                            raise ValueError("Invalid catalog record")
                        values = [convert(v, k) for v, k in zip(row, columns.values())]
                        out.execute(f"INSERT INTO {table} VALUES({placeholders})", values)
                        count += 1
                    if not 0 < count <= 1000:
                        raise ValueError("Unexpected row count")
                    counts.append(count)
            if out.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
                raise ValueError("Integrity check failed")
        temp.chmod(0o400)
        os.replace(temp, target)
        fd = os.open(directory, os.O_RDONLY)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    return tuple(counts)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("directory", type=Path)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--describe", action="store_true")
    mode.add_argument("--approved", type=Path)
    args = parser.parse_args()
    os.umask(0o077)
    if args.describe:
        with closing(connect(args.source)) as src:
            print(json.dumps(schema(src), indent=2))
    else:
        approved = json.loads(args.approved.read_text()) if args.approved else None
        if args.approved and not isinstance(approved, dict):
            parser.error("Expected an approved column map")
        print("Published %d series and %d volumes" % snapshot(args.source, args.directory, approved))
