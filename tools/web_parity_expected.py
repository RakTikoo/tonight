"""Generate expected planner results (CPython) for the web parity run.

Usage: ../venv/bin/python tools/web_parity_expected.py > /tmp/tonight-expected.json

The Node script tools/web_parity.mjs runs the same cases through the
browser package (docs/py/, via Pyodide: Astropy 7.0 + astroplan 1.0
from PyPI) and requires the exit code, stdout, stderr and the plan CSV
to match exactly. Two documented browser-build differences, neither of
which changes any printed value: the browser build selects Astropy's
bundled IERS-B table before running (the tool's own documented offline
fallback — the browser Astropy's bundled IERS-A predictions are too
old for 2026 dates and Astropy refuses with them; with IERS-B every
printed time, airmass and Moon figure matched exactly), and the plan
CSV is compared with trailing blank lines at end-of-file ignored (the
WASM filesystem keeps one extra). stderr is compared exactly for the
error cases (the tool's own messages); for the success cases,
Astropy's own IERS-coverage warning lines are stripped from both
sides first — the browser build's older bundled tables emit them
("times are outside of range covered by IERS table", the polar-motion
and leap-second notices) where a current Astropy stays silent. Those
warnings are part of the browser run's real output and the web page
shows them; they change no printed value in these cases.
"""
import contextlib
import io
import json
import os
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from tonight import cli  # noqa: E402

SITE = "-31.2733,-70.7033,2300"
CASES = [
    {"case": "demo", "files": {"targets.csv": "examples/targets.csv"},
     "argv": ["plan", "targets.csv", "--site", SITE, "--date", "2026-12-15",
              "--out", "plan.csv"]},
    {"case": "rank-total-airmass", "files": {"targets.csv": "examples/targets.csv"},
     "argv": ["plan", "targets.csv", "--site", SITE, "--date", "2026-12-15",
              "--out", "plan.csv", "--rank-by", "total",
              "--max-airmass", "1.5"]},
    {"case": "moon-sep", "files": {"targets.csv": "examples/targets.csv"},
     "argv": ["plan", "targets.csv", "--site", SITE, "--date", "2026-12-15",
              "--out", "plan.csv", "--min-moon-sep-deg", "100"]},
    {"case": "bad-site", "files": {"targets.csv": "examples/targets.csv"},
     "argv": ["plan", "targets.csv", "--site", "not-a-site",
              "--date", "2026-12-15", "--out", "plan.csv"]},
    {"case": "bad-date", "files": {"targets.csv": "examples/targets.csv"},
     "argv": ["plan", "targets.csv", "--site", SITE,
              "--date", "15/12/2026", "--out", "plan.csv"]},
]

root = Path(__file__).resolve().parent.parent
out = []
for case in CASES:
    with tempfile.TemporaryDirectory() as td:
        for name, src in case["files"].items():
            Path(td, name).write_bytes((root / src).read_bytes())
        old = os.getcwd()
        os.chdir(td)
        try:
            stdout, stderr = io.StringIO(), io.StringIO()
            try:
                with contextlib.redirect_stdout(stdout), \
                        contextlib.redirect_stderr(stderr):
                    code = cli.main(case["argv"])
            except SystemExit as exc:
                code = exc.code if isinstance(exc.code, int) else 2
            plan_csv = Path("plan.csv").read_text() \
                if Path("plan.csv").exists() else None
            if plan_csv is not None:
                plan_csv = plan_csv.rstrip("\r\n")
        finally:
            os.chdir(old)
    out.append({"case": case["case"], "code": code,
                "stdout": stdout.getvalue(), "stderr": stderr.getvalue(),
                "plan_csv": plan_csv})
print(json.dumps(out))
