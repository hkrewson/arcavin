"""Compare two read-only catalog snapshots for the isolated dashboard rehearsal."""
import argparse
import hashlib
import json
from contextlib import closing
from pathlib import Path

from catalog_snapshot import connect


def groups(path):
    with closing(connect(path)) as db:
        totals = list(db.execute(
            "SELECT SeriesId,count(*),sum(Pages) FROM Volume GROUP BY SeriesId ORDER BY SeriesId"
        ))
        series = list(db.execute("SELECT Id,Pages FROM Series ORDER BY Id"))
        if not totals or [(key, pages) for key, _, pages in totals] != series:
            raise ValueError("Volume groups and series totals disagree")
        return totals


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("report", type=Path)
    args = parser.parse_args()
    if args.source.samefile(args.report):
        parser.error("Use distinct source and reporting databases")
    source = groups(args.source)
    if source != groups(args.report):
        parser.error("Source and reporting groups disagree")
    print(hashlib.sha256(json.dumps(source, separators=(",", ":")).encode()).hexdigest())


if __name__ == "__main__":
    main()
