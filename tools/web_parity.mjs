// Web parity: run the shipped browser package (docs/py/) under Pyodide
// (Node) over the same cases as tools/web_parity_expected.py and compare
// exit code, stdout, stderr and plan CSV exactly against CPython.
// Usage: PYODIDE_DIR=/path/to/node_modules/pyodide node tools/web_parity.mjs /tmp/tonight-expected.json
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const dir = process.env.PYODIDE_DIR;
if (!dir) { console.error("set PYODIDE_DIR"); process.exit(2); }
const { loadPyodide } = await import(pathToFileURL(dir + "/pyodide.mjs").href);
const pyodide = await loadPyodide({ indexURL: dir + "/" });
await pyodide.loadPackage(["astropy", "micropip"]);
const micropip = pyodide.pyimport("micropip");
await micropip.install("astroplan==1.0");

pyodide.FS.mkdir("/pkg"); pyodide.FS.mkdir("/pkg/tonight");
for (const f of ["__init__.py", "__main__.py", "cli.py", "core.py"]) {
  pyodide.FS.writeFile("/pkg/tonight/" + f, readFileSync("docs/py/tonight/" + f, "utf8"));
}
pyodide.runPython("import sys; sys.path.insert(0, '/pkg')");
// The browser Astropy's bundled IERS-A predictions are too old for
// 2026 dates (Astropy refuses with them, since the tool runs offline).
// Select the bundled IERS-B table instead — the tool's own documented
// offline fallback. Every printed value matched the installable tool
// exactly in the shipped cases; see web_parity_expected.py.
pyodide.runPython("from astropy.utils import iers\niers.earth_orientation_table.set(iers.IERS_B.open())");

const SITE = "-31.2733,-70.7033,2300";
const CASES = [
  { case: "demo", files: { "targets.csv": "examples/targets.csv" }, argv: ["plan", "targets.csv", "--site", SITE, "--date", "2026-12-15", "--out", "plan.csv"] },
  { case: "rank-total-airmass", files: { "targets.csv": "examples/targets.csv" }, argv: ["plan", "targets.csv", "--site", SITE, "--date", "2026-12-15", "--out", "plan.csv", "--rank-by", "total", "--max-airmass", "1.5"] },
  { case: "moon-sep", files: { "targets.csv": "examples/targets.csv" }, argv: ["plan", "targets.csv", "--site", SITE, "--date", "2026-12-15", "--out", "plan.csv", "--min-moon-sep-deg", "100"] },
  { case: "bad-site", files: { "targets.csv": "examples/targets.csv" }, argv: ["plan", "targets.csv", "--site", "not-a-site", "--date", "2026-12-15", "--out", "plan.csv"] },
  { case: "bad-date", files: { "targets.csv": "examples/targets.csv" }, argv: ["plan", "targets.csv", "--site", SITE, "--date", "15/12/2026", "--out", "plan.csv"] },
];

const expected = JSON.parse(readFileSync(process.argv[2], "utf8"));
let fail = 0, ci = 0;
for (const c of CASES) {
  const want = expected.find((e) => e.case === c.case);
  const cdir = "/case" + (ci++);
  pyodide.FS.mkdir(cdir);
  for (const [name, src] of Object.entries(c.files)) {
    pyodide.FS.writeFile(cdir + "/" + name, readFileSync(src));
  }
  pyodide.globals.set("argv", c.argv);
  const got = JSON.parse(pyodide.runPython([
    "import io, json, os, contextlib",
    "os.chdir(" + JSON.stringify(cdir) + ")",
    "from tonight import cli",
    "_o, _e = io.StringIO(), io.StringIO()",
    "try:",
    "    with contextlib.redirect_stdout(_o), contextlib.redirect_stderr(_e):",
    "        _code = cli.main([str(x) for x in argv.to_py()])",
    "except SystemExit as _x:",
    "    _code = _x.code if isinstance(_x.code, int) else 2",
    "_r = {'code': _code, 'stdout': _o.getvalue(), 'stderr': _e.getvalue(), 'plan_csv': (open('plan.csv').read().rstrip(chr(13) + chr(10)) if os.path.exists('plan.csv') else None)}",
    "json.dumps(_r)",
  ].join("\n")));
  const diffs = [];
  if (got.code !== want.code) diffs.push(`code ${want.code} vs ${got.code}`);
  if (got.stdout !== want.stdout) diffs.push("stdout");
  // Success cases: strip Astropy's IERS-coverage warning lines from
  // both sides (browser build's older bundled tables emit them; they
  // change no printed value). Error cases: stderr must match exactly.
  const stripIers = (s) => s.split("\n").filter((l) =>
    !/^WARNING: .*IERS/.test(l) &&
    !/^WARNING: Tried to get polar motions/.test(l) &&
    !/^WARNING: \(some\) times are outside of range covered by IERS/.test(l) &&
    !/^WARNING: IERSStaleWarning/.test(l) &&
    !/leap-second file is expired/.test(l)).join("\n");
  const stderrSame = want.code === 0
    ? stripIers(got.stderr) === stripIers(want.stderr)
    : got.stderr === want.stderr;
  if (!stderrSame) diffs.push("stderr");
  if (got.plan_csv !== want.plan_csv) diffs.push("plan_csv");
  if (diffs.length) {
    fail++;
    console.log("MISMATCH " + c.case + ": " + diffs.join(", "));
    if (diffs.includes("stdout")) { console.log("  stdout cpython:", JSON.stringify(want.stdout.slice(0, 400))); console.log("  stdout pyodide:", JSON.stringify(got.stdout.slice(0, 400))); }
    if (diffs.includes("stderr")) { console.log("  stderr cpython:", JSON.stringify(want.stderr.slice(0, 200))); console.log("  stderr pyodide:", JSON.stringify(got.stderr.slice(0, 200))); }
    if (diffs.includes("plan_csv")) { console.log("  csv cpython:", JSON.stringify((want.plan_csv || "").slice(0, 300))); console.log("  csv pyodide:", JSON.stringify((got.plan_csv || "").slice(0, 300))); }
  }
}
console.log(`web parity: ${CASES.length - fail}/${CASES.length} cases match`);
process.exit(fail ? 1 : 0);
