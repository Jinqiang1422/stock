"""Install the exact Sequoia-X revision into a private, replaceable environment."""
import os
from pathlib import Path
import subprocess
import sys
import venv

REVISION = "6a74fedf7a009563b009d57d2b60a212552c0748"
URL = "https://github.com/sngyai/Sequoia-X.git"
root = Path(__file__).resolve().parents[1] / "data" / "sequoia"
source = root / "upstream"
env = root / "venv"
python = env / ("Scripts/python.exe" if os.name == "nt" else "bin/python")

if sys.version_info < (3, 10):
    raise SystemExit("Requires Python 3.10+")
root.mkdir(parents=True, exist_ok=True)
if not source.exists():
    subprocess.run(["git", "init", str(source)], check=True)
    subprocess.run(["git", "fetch", "--depth=1", URL, REVISION], cwd=source, check=True)
    subprocess.run(["git", "checkout", "--detach", REVISION], cwd=source, check=True)
if subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=source, text=True).strip() != REVISION:
    raise SystemExit("Unexpected upstream revision. Move data/sequoia/upstream aside and retry.")
if not python.exists():
    venv.create(env, with_pip=True)
# Newer AkShare releases renamed the calendar and daily quote APIs.
subprocess.run([str(python), "-m", "pip", "install", str(source), "akshare==1.18.60",
                "tickflow==0.1.26", "baostock==0.9.4", "tzdata",
                "pandas==3.0.1" if sys.version_info >= (3,11) else "pandas==2.3.3"], check=True)
subprocess.run([str(python), "-c", "from sequoia_x.data.selection import select_daily_engine"], check=True)
print("Sequoia-X ready", REVISION)
