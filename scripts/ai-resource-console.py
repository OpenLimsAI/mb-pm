"""Operator-only loopback console for the G6550 resource planner."""
import argparse
import hashlib
import hmac
import json
import secrets
import subprocess
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).resolve().parent
ASSETS = HERE.parent / "public" / "hardware-allocation"
INDEX = "/hardware-allocation/index.html"
ASSET_NAMES = {"index.html", "planner.js", "panel.js", "panel.css"}


def execute(operation, inventory, plan):
    with tempfile.TemporaryDirectory(prefix="ai-resource-plan-") as directory:
        path = Path(directory) / "plan.json"
        path.write_text(json.dumps(plan, ensure_ascii=False), encoding="utf-8")
        cmd = [sys.executable, str(HERE / "ai-resource-host.py"), operation,
               "--inventory", str(inventory), "--plan", str(path)]
        result = subprocess.run(cmd, capture_output=True, text=True, check=False)
        return result.returncode == 0, (result.stdout + result.stderr).strip()


class Console(ThreadingHTTPServer):
    def __init__(self, port, inventory, runner=execute):
        super().__init__(("127.0.0.1", port), Handler)
        self.inventory = inventory
        self.runner = runner
        self.token = secrets.token_urlsafe(32)
        self.lock = threading.Lock()
        self.pending = None

    def operate(self, operation, plan, ticket):
        digest = hashlib.sha256(json.dumps(plan, sort_keys=True).encode()).hexdigest()
        if not self.lock.acquire(blocking=False):
            return 409, {"message": "另一项宿主操作正在执行。"}
        try:
            if operation == "apply":
                pending, self.pending = self.pending, None
                if (not pending or ticket != pending[0] or digest != pending[1]
                        or time.monotonic() > pending[2]):
                    return 409, {"message": "方案已变更或预检已过期，请重新预检。"}
                ok, current = self.runner("check", self.inventory, plan)
                if not ok or current != pending[3]:
                    return 409, {"message": "宿主状态与上次预检不一致，请重新预检。\n" + current}
            else:
                self.pending = None
            ok, report = self.runner(operation, self.inventory, plan)
            reply = {"message": report}
            if ok and operation == "check":
                ticket = secrets.token_urlsafe(24)
                self.pending = (ticket, digest, time.monotonic() + 300, report)
                reply["ticket"] = ticket
            return (200 if ok else 422), reply
        finally:
            self.lock.release()


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        # No URLs, request bodies, or credentials in HTTP logs.
        pass

    def output(self, status, content, mime):
        self.send_response(status)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'")
        self.end_headers()
        self.wfile.write(content)

    def reply(self, status, value):
        self.output(status, json.dumps(value, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def valid_host(self):
        port = self.server.server_port
        return self.headers.get("Host") in {f"localhost:{port}", f"127.0.0.1:{port}"}

    def do_GET(self):
        if not self.valid_host():
            return self.reply(403, {"message": "仅接受本机管理地址。"})
        path = urlsplit(self.path).path
        if path == "/":
            self.send_response(302)
            self.send_header("Location", INDEX)
            self.end_headers()
            return
        if path == "/hardware-allocation/host-controls.js":
            asset = HERE / "hardware-host-controls.js"
        elif path.startswith("/hardware-allocation/") and path.split("/", 2)[2] in ASSET_NAMES:
            asset = ASSETS / path.split("/", 2)[2]
        else:
            return self.reply(404, {"message": "资源不存在。"})
        content = asset.read_bytes()
        if asset.name == "index.html":
            content = content.replace(b"<html ", b'<html data-host-mode="true" ', 1)
            content = content.replace(b"</body>", b'<script defer src="./host-controls.js"></script></body>')
        mime = {".html": "text/html", ".js": "text/javascript", ".css": "text/css"}[asset.suffix]
        self.output(200, content, mime + "; charset=utf-8")

    def do_POST(self):
        credential = self.headers.get("Authorization", "").encode()
        if (not self.valid_host() or self.headers.get("Origin") != "http://" + self.headers.get("Host", "")
                or not hmac.compare_digest(credential, ("Bearer " + self.server.token).encode())):
            return self.reply(403, {"message": "请核对本机控制台地址和本次运行的管理口令。"})
        if self.path not in ("/host/check", "/host/apply"):
            return self.reply(404, {"message": "未知操作。"})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 < size <= 16384 or self.headers.get_content_type() != "application/json":
                raise ValueError()
            payload = json.loads(self.rfile.read(size))
            if not isinstance(payload, dict) or not isinstance(payload.get("plan"), dict):
                raise ValueError()
        except (ValueError, RecursionError, UnicodeError):
            return self.reply(400, {"message": "配置请求格式错误。"})
        try:
            status, response = self.server.operate(self.path.split("/")[-1], payload["plan"], payload.get("ticket"))
        except (OSError, RecursionError, ValueError):
            status, response = 500, {"message": "宿主工具调用失败，请查看本机配置并重新预检。"}
        self.reply(status, response)

    def setup(self):
        super().setup()
        self.connection.settimeout(15)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="本机硬件资源管理控制台")
    parser.add_argument("--inventory", required=True, type=Path)
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    inventory = args.inventory.resolve(strict=True)
    with Console(args.port, inventory) as server:
        try:
            with open("/dev/tty", "w") as tty:
                print(f"http://localhost:{server.server_port}{INDEX}\n本次管理口令 {server.token}", file=tty)
        except OSError:
            sys.exit("需要交互式终端，以便向操作员显示本次管理口令。")
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
