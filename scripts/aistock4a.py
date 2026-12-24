"""Run the original web app on loopback for the lifetime of the Node dashboard."""
import os
from pathlib import Path
import socket
import sys
import threading

import uvicorn
from fastapi.responses import JSONResponse

root = Path(__file__).resolve().parents[1] / "data" / "aistock4a"
sys.path.insert(0, str(root / "upstream" / "backend"))
host = "127.0.0.1"
listener = socket.socket()
try:
    listener.bind((host, 5189))
except OSError:
    listener.bind((host, 0))
port = listener.getsockname()[1]
os.environ.update(HOST=host, PORT=str(port), ASTOCK_DATA_DIR=str(root / "store"),
                  ASTOCK_OPS_SNAPSHOT="0", SCHEDULER_ENABLED="0", STORAGE_READ="files",
                  APP_PROFILE="oss", AUTH_ENABLED="1", CORS_ALLOW_ORIGINS=f"http://{host}:{port}")
from main import app


@app.middleware("http")
async def local_only(request, call_next):
    address = f"{host}:{port}"
    origin = request.headers.get("origin")
    if request.headers.get("host") != address or (
        (origin or request.method not in ("GET", "HEAD")) and origin != f"http://{address}"
    ):
        return JSONResponse({"detail": "仅限本机同源操作"}, status_code=403)
    response = await call_next(request)
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    return response


server = uvicorn.Server(uvicorn.Config(app, host=host, port=port, log_level="warning",
                                      access_log=False, proxy_headers=False))


def parent_pipe():
    # Windows TerminateProcess does not run Node's exit callbacks. EOF still arrives.
    sys.stdin.buffer.read()
    server.should_exit = True


threading.Thread(target=parent_pipe, daemon=True).start()
print(f"@local {port}", flush=True)
server.run(sockets=[listener])
