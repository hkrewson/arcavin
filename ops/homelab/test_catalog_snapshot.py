import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from catalog_snapshot import schema, snapshot
from catalog_digest import groups


class CatalogProjection(unittest.TestCase):
    def test_reconciliation_uses_each_series_total(self):
        with tempfile.TemporaryDirectory() as work:
            folder = Path(work)
            source = folder / "source.db"
            with closing(sqlite3.connect(source)) as writer:
                writer.executescript("""
                    CREATE TABLE Series(Id INTEGER PRIMARY KEY,Name TEXT,Pages INTEGER);
                    CREATE TABLE Volume(Id INTEGER PRIMARY KEY,Name TEXT,Pages INTEGER,SeriesId INTEGER);
                    INSERT INTO Series VALUES(10,'North',120),(2,'South',80);
                    INSERT INTO Volume VALUES(1,'One',50,10),(2,'Two',70,10),(3,'Three',80,2);
                """)
                snapshot(source, folder)
                expected = [(2, 1, 80), (10, 2, 120)]
                self.assertEqual(groups(source), expected)
                self.assertEqual(groups(folder / "catalog.sqlite"), expected)
                writer.executescript("UPDATE Volume SET Pages=Pages+CASE Id WHEN 1 THEN 1 WHEN 3 THEN -1 ELSE 0 END")
                with self.assertRaisesRegex(ValueError, "disagree"):
                    groups(source)

    def test_approved_projection_and_schema_drift(self):
        with tempfile.TemporaryDirectory() as work:
            folder = Path(work)
            source = folder / "source.db"
            report = folder / "catalog.sqlite"
            with closing(sqlite3.connect(source)) as writer:
                writer.executescript("""
                    CREATE TABLE Series(Id INTEGER PRIMARY KEY, Name TEXT, Pages INTEGER, Path TEXT, Time REAL);
                    CREATE TABLE Volume(Id INTEGER PRIMARY KEY, Name TEXT, Pages INTEGER, SeriesId INTEGER, Extra INTEGER);
                    INSERT INTO Series VALUES(1,'Example',120,NULL,0.123456789012345);
                    INSERT INTO Volume VALUES(2,'One',120,1,0);
                """)
                approved = schema(writer)
                self.assertEqual(snapshot(source, folder, approved), (1, 1))
                with closing(sqlite3.connect(report)) as db:
                    self.assertEqual(db.execute("SELECT Path, Time FROM Series").fetchone(), (None, "0.123456789012345"))
                    self.assertEqual(db.execute("SELECT Extra FROM Volume").fetchone(), (0,))
                original = report.read_bytes()
                writer.execute("ALTER TABLE Series ADD COLUMN Unreviewed TEXT")
                with self.assertRaisesRegex(ValueError, "schema"):
                    snapshot(source, folder, approved)
                self.assertEqual(report.read_bytes(), original)
                writer.execute("UPDATE Series SET Time='bad'")
                writer.commit()
                with self.assertRaisesRegex(ValueError, "value"):
                    snapshot(source, folder, schema(writer))
                self.assertEqual(report.read_bytes(), original)

    def test_only_selected_fields_and_atomic_replacement(self):
        with tempfile.TemporaryDirectory() as work:
            folder = Path(work)
            source = folder / "source.db"
            report = folder / "catalog.sqlite"
            with closing(sqlite3.connect(source)) as writer:
                writer.executescript("""
                    PRAGMA journal_mode=WAL;
                    CREATE TABLE Series(Id INTEGER PRIMARY KEY,Name TEXT,Pages INTEGER,Folder TEXT);
                    CREATE TABLE Volume(Id INTEGER PRIMARY KEY,Name TEXT,Pages INTEGER,SeriesId INTEGER);
                    CREATE TABLE Private(Id INTEGER);
                    INSERT INTO Series VALUES(1,'Example',100,'private');
                    INSERT INTO Volume VALUES(2,'One',100,1);
                """)
                writer.execute("UPDATE Series SET Name='Uncommitted'")
                self.assertEqual(snapshot(source, folder), (1, 1))
                writer.rollback()
                self.assertEqual(report.stat().st_mode & 0o777, 0o400)
                with closing(sqlite3.connect(report.as_uri() + "?mode=ro", uri=True)) as db:
                    self.assertEqual(db.execute("SELECT * FROM Volume").fetchall(), [(2, "One", 100, 1)])
                    self.assertEqual(db.execute("SELECT * FROM Series").fetchall(), [(1, "Example", 100)])
                    self.assertEqual(db.execute("SELECT count(*) FROM sqlite_schema WHERE type='table'").fetchone(), (2,))
                    self.assertEqual(db.execute("PRAGMA foreign_key_list(Volume)").fetchone()[2:5], ("Series", "SeriesId", "Id"))
                original = report.read_bytes()
                for command in ("UPDATE Volume SET SeriesId=99", "DELETE FROM Volume", "UPDATE Series SET Pages=-1"):
                    with writer:
                        writer.execute(command)
                    with self.assertRaises((ValueError, sqlite3.IntegrityError)):
                        snapshot(source, folder)
                    self.assertEqual(report.read_bytes(), original)
                    writer.executescript("DELETE FROM Volume; INSERT INTO Volume VALUES(2,'One',100,1);")
                writer.executescript("UPDATE Series SET Pages=125; UPDATE Volume SET Pages=125;")
                snapshot(source, folder)
                self.assertNotEqual(report.read_bytes(), original)
                with self.assertRaises(ValueError):
                    snapshot(report, folder)
                writer.executescript("""
                    WITH RECURSIVE ids(i) AS (VALUES(3) UNION ALL SELECT i+1 FROM ids WHERE i<1002)
                    INSERT INTO Volume SELECT i,'Extra',1,1 FROM ids;
                """)
                published = report.read_bytes()
                with self.assertRaisesRegex(ValueError, "row count"):
                    snapshot(source, folder)
                self.assertEqual(report.read_bytes(), published)


if __name__ == "__main__":
    unittest.main()
