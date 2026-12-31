"""Exercise destination retention using temporary directories only."""
import contextlib
import datetime as dt
import hashlib
import io
import runpy
import tempfile
import unittest
from pathlib import Path

retention = runpy.run_path(str(Path(__file__).with_name("nas-retention.py")))
NOW = dt.datetime(2026, 12, 18, 9)


class RetentionTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()

    def create(self, hours):
        stamp = NOW - dt.timedelta(hours=hours)
        folder = self.root / stamp.strftime(retention["FORMAT"])
        folder.mkdir()
        with (folder / "SHA256SUMS").open("w") as manifest:
            for name in retention["FULL"] - {"SHA256SUMS"}:
                data = name.encode()
                (folder / name).write_bytes(data)
                print(hashlib.sha256(data).hexdigest(), name, file=manifest)
        return folder

    def apply(self, write=True):
        with contextlib.redirect_stdout(io.StringIO()):
            retention["run"](self.root, NOW, write)

    def test_periods(self):
        runs = [NOW - dt.timedelta(hours=h) for h in range(1, 11000, 6)]
        keep = retention["select"](runs, NOW)
        self.assertTrue(set(runs[:4]) <= keep)
        for key, count in [(lambda t: t.date(), 14),
                           (lambda t: t.isocalendar()[:2], 8),
                           (lambda t: (t.year, t.month), 12)]:
            periods = {}
            for stamp in runs:
                periods.setdefault(key(stamp), stamp)
            self.assertTrue(set(list(periods.values())[:count]) <= keep)
        self.assertEqual(len({(t.year, t.month) for t in keep}), 12)

    def test_preview_and_apply(self):
        self.create(1)
        self.create(25)
        old = self.create(26)
        unrelated = self.root / "manual"
        unrelated.mkdir()
        self.apply(False)
        self.assertTrue(old.exists())
        self.apply()
        self.assertFalse(old.exists())
        self.assertTrue(unrelated.is_dir())

    def test_refuse_corrupt_expiring_archive(self):
        self.create(1)
        self.create(25)
        old = self.create(26)
        (old / "server.arcavin").write_bytes(b"changed")
        with self.assertRaises(ValueError):
            self.apply()
        self.assertEqual(len(list(old.iterdir())), 4)

    def test_refuse_symlink(self):
        self.create(1)
        (self.root / "20261215T000000Z").symlink_to(self.root)
        with self.assertRaises(ValueError):
            self.apply()

    def test_stale_incomplete_and_in_progress(self):
        self.create(9)
        self.create(0)
        with self.assertRaises(RuntimeError):
            self.apply()
        (self.create(1) / "agent.arcavin").unlink()
        with self.assertRaises(ValueError):
            self.apply()


if __name__ == "__main__":
    unittest.main()
