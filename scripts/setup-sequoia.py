"""Install the exact Sequoia-X revision into a private, replaceable environment."""
import os
from pathlib import Path
import subprocess
import sys
import sysconfig
import venv

REVISION = "6a74fedf7a009563b009d57d2b60a212552c0748"
URL = "https://github.com/sngyai/Sequoia-X.git"
root = Path(__file__).resolve().parents[1] / "data" / "sequoia"
source = root / "upstream"
env = root / "venv"
python = env / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def repair_launcher():
    """Rebind a Windows venv after its base runtime was removed. Never run pip here."""
    cfg = env / "pyvenv.cfg"
    original = cfg.read_bytes()
    fields = dict(line.split(" = ", 1) for line in original.decode("utf-8").splitlines() if " = " in line)
    version = ".".join(fields["version"].split(".")[:2])
    if os.name != "nt" or not python.is_file() or (Path(fields["home"]) / "python.exe").exists():
        raise SystemExit("No missing Windows base interpreter to repair")
    # Match the installed native modules, including Python minor version and CPU.
    suffix = sysconfig.get_config_var("EXT_SUFFIX")
    if (version != f"{sys.version_info.major}.{sys.version_info.minor}" or not suffix
            or not any((env / "Lib/site-packages/pandas/_libs").glob("*" + suffix))):
        raise SystemExit(f"Use a compatible Python {version} interpreter")
    builder = venv.EnvBuilder()
    try:
        builder.create_configuration(builder.ensure_directories(str(env)))
        subprocess.run([str(python), "-I", "-c", "import sys; assert sys.prefix != sys.base_prefix"],
                       timeout=10, check=True)
    except BaseException:
        cfg.write_bytes(original)
        raise


if sys.version_info < (3, 10):
    raise SystemExit("Requires Python 3.10+")
if sys.argv[1:] == ["--repair"]:
    repair_launcher()
    raise SystemExit(0)
if sys.argv[1:]:
    raise SystemExit("Usage: setup-sequoia.py [--repair]")
root.mkdir(parents=True, exist_ok=True)
if not source.exists():
    subprocess.run(["git", "init", str(source)], check=True)
    subprocess.run(["git", "fetch", "--depth=1", URL, REVISION], cwd=source, check=True)
    subprocess.run(["git", "checkout", "--detach", REVISION], cwd=source, check=True)
if subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=source, text=True).strip() != REVISION:
    raise SystemExit("Unexpected upstream revision. Move data/sequoia/upstream aside and retry.")
if not python.exists():
    venv.create(env, with_pip=True)
elif os.name == "nt" and subprocess.run([str(python), "-I", "-c", "pass"], timeout=10).returncode == 103:
    repair_launcher()
# Newer AkShare releases renamed the calendar and daily quote APIs.
subprocess.run([str(python), "-m", "pip", "install", str(source), "akshare==1.18.60",
                "tickflow==0.1.26", "baostock==0.9.4", "tzdata",
                "pandas==3.0.1" if sys.version_info >= (3,11) else "pandas==2.3.3"], check=True)
subprocess.run([str(python), "-c", "from sequoia_x.data.selection import select_daily_engine"], check=True)
print("Sequoia-X ready", REVISION)
