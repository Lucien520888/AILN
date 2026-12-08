#!/usr/bin/env python3
"""Minimal Chrome DevTools Protocol driver for the DoL dev build.

The dev APK (com.vrelnir.dol.dev) is debuggable, so Cordova enables WebView
debugging automatically and exposes `@webview_devtools_remote_<pid>`.

Examples:
  python tools/device/cdp.py eval "window.ailn?.debug.gate()"
  python tools/device/cdp.py eval "Save.serialize()" --out clean.save
  python tools/device/cdp.py shot bedroom.png
  python tools/device/cdp.py tap 540 1600
"""
import argparse
import json
import subprocess
import sys
import time
import urllib.request

ADB = r"C:\Users\fpuser\AppData\Local\Android\Sdk\platform-tools\adb.exe"
SERIAL = "127.0.0.1:16384"
PORT = 9333
PKG = "com.vrelnir.dol.dev"


def adb(*args: str) -> str:
    return subprocess.run([ADB, "-s", SERIAL, *args], capture_output=True, text=True, check=False).stdout.strip()


def webview_pid() -> str:
    pid = adb("shell", f"pidof {PKG}")
    if not pid:
        sys.exit(f"{PKG} is not running; start it first")
    return pid.split()[0]


def attach(port: int = PORT):
    import websocket  # websocket-client

    pid = webview_pid()
    adb("forward", f"tcp:{port}", f"localabstract:webview_devtools_remote_{pid}")
    last = None
    for _ in range(20):
        try:
            targets = json.load(urllib.request.urlopen(f"http://127.0.0.1:{port}/json", timeout=3))
            page = next(t for t in targets if t.get("type") == "page")
            ws = websocket.create_connection(page["webSocketDebuggerUrl"], timeout=20)
            return ws
        except Exception as exc:  # noqa: BLE001
            last = exc
            time.sleep(0.5)
    sys.exit(f"cannot attach to WebView devtools: {last}")


class Cdp:
    def __init__(self, port: int = PORT):
        self.ws = attach(port)
        self.seq = 0

    def call(self, method: str, params: dict | None = None) -> dict:
        self.seq += 1
        self.ws.send(json.dumps({"id": self.seq, "method": method, "params": params or {}}))
        while True:
            msg = json.loads(self.ws.recv())
            if msg.get("id") == self.seq:
                if "error" in msg:
                    raise RuntimeError(msg["error"])
                return msg.get("result", {})

    def eval(self, expression: str, timeout: float = 30.0):
        result = self.call("Runtime.evaluate", {
            "expression": expression,
            "awaitPromise": True,
            "returnByValue": True,
            "userGesture": True,
            "timeout": int(timeout * 1000),
        })
        if result.get("exceptionDetails"):
            details = result["exceptionDetails"]
            text = details.get("exception", {}).get("description") or details.get("text")
            raise RuntimeError(text)
        return result.get("result", {}).get("value")

    def screenshot(self, path: str) -> None:
        data = self.call("Page.captureScreenshot", {"format": "png"})["data"]
        import base64
        open(path, "wb").write(base64.b64decode(data))

    def tap(self, x: int, y: int) -> None:
        for kind in ("mousePressed", "mouseReleased"):
            self.call("Input.dispatchMouseEvent", {
                "type": kind, "x": x, "y": y,
                "button": "left", "clickCount": 1,
            })

    def close(self) -> None:
        self.ws.close()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("action", choices=["eval", "shot", "tap", "targets", "dialog", "call"])
    ap.add_argument("value", nargs="?")
    ap.add_argument("--out")
    ap.add_argument("--port", type=int, default=PORT)
    args = ap.parse_args()

    if args.action == "targets":
        print(json.dumps(json.load(urllib.request.urlopen(f"http://127.0.0.1:{args.port}/json")), ensure_ascii=False, indent=2))
        return

    cdp = Cdp(args.port)
    try:
        if args.action == "eval":
            value = cdp.eval(args.value or "undefined")
            text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2)
            if args.out:
                open(args.out, "w", encoding="utf-8").write(text)
                print(f"wrote {args.out} ({len(text)} chars)")
            else:
                print(text)
        elif args.action == "shot":
            out = args.out or args.value or "screen.png"
            cdp.screenshot(out)
            print(f"wrote {out}")
        elif args.action == "tap":
            x, y = (args.value or "").split(",")
            cdp.tap(int(x), int(y))
            print(f"tap {x},{y}")
        elif args.action == "dialog":
            print(cdp.call("Page.handleJavaScriptDialog", {"accept": True}))
        elif args.action == "call":
            method, _, raw = (args.value or "").partition(":")
            print(cdp.call(method, json.loads(raw) if raw else {}))
    finally:
        cdp.close()


if __name__ == "__main__":
    main()
