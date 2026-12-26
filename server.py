#!/usr/bin/env python3
"""Local HTTP server for בדרך PWA with proper MIME types."""
import functools
import http.server
import mimetypes
import os
import socketserver
import sys
import webbrowser

mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("image/svg+xml", ".svg")

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8080
ROOT = os.path.dirname(os.path.abspath(__file__))


class PWAHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        if self.path.endswith("sw.js") or self.path.endswith(".webmanifest"):
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def log_message(self, format, *args):
        print(f"[server] {format % args}")


def main():
    handler = functools.partial(PWAHandler, directory=ROOT)
    socketserver.ThreadingTCPServer.allow_reuse_address = True
    with socketserver.ThreadingTCPServer(("127.0.0.1", PORT), handler) as httpd:
        url = f"http://localhost:{PORT}"
        print(f"בדרך רץ על: {url}")
        print("לעצירה לחץ Ctrl+C")
        if "--no-browser" not in sys.argv:
            try:
                webbrowser.open(url)
            except Exception:
                pass
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            print("\nנסגר.")


if __name__ == "__main__":
    main()
