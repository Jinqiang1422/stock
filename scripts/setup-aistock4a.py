"""Install an unmodified AIStock4A checkout outside the shared software tree."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import venv

REVISION = "2fc58c3470c8b28d181b7488b3cba1953dd87e6a"
URL = "https://github.com/imdodd/AIStock4A.git"
root = Path(__file__).resolve().parents[1] / "data" / "aistock4a"
source = root / "upstream"
env = root / "venv"
python = env / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
if sys.version_info < (3, 11):
    sys.exit("Requires Python 3.11+")
root.mkdir(parents=True, exist_ok=True)
if not source.exists() or not any(source.iterdir()):
    subprocess.run(["git", "init", str(source)], check=True)
if not (source / ".git").is_dir():
    sys.exit("Unexpected AIStock4A directory. Keep local files and check the upstream folder.")
probe = subprocess.run(["git", "rev-parse", "--verify", "--quiet", "HEAD"], cwd=source, capture_output=True)
if probe.returncode and not any(p.name != ".git" for p in source.iterdir()):
    subprocess.run(["git", "fetch", "--depth=1", URL, REVISION], cwd=source, check=True)
    subprocess.run(["git", "checkout", "--detach", REVISION], cwd=source, check=True)
head = subprocess.run(["git", "rev-parse", "--verify", "--quiet", "HEAD"], cwd=source, text=True, capture_output=True).stdout.strip()
if head != REVISION:
    sys.exit("Unexpected checkout. Keep local work and move data/aistock4a/upstream aside before retrying.")
if not python.exists() or subprocess.run([str(python), "-V"]).returncode:
    venv.create(env, with_pip=True)
subprocess.run([str(python), "-m", "pip", "install", "-r", str(source / "requirements.txt"),
                "-r", str(source / "requirements-scheduler.txt")], check=True)
subprocess.run([str(python), "-c", "import fastapi, uvicorn, apscheduler"], check=True)
raw = root / "store" / "raw"
raw.mkdir(parents=True, exist_ok=True)
if not (raw / "sectors_meta.json").exists():
    shutil.copyfile(source / "backend/data/raw/sectors_meta.json", raw / "sectors_meta.json")
print("AIStock4A ready", REVISION)
