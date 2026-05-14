#!/usr/bin/env bash

PORT="${PORT:-8081}"
export PORT

python3 - <<'PY'
from http.server import HTTPServer, SimpleHTTPRequestHandler
import os


class NoCacheHandler(SimpleHTTPRequestHandler):
	def end_headers(self):
		self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
		self.send_header("Pragma", "no-cache")
		self.send_header("Expires", "0")
		super().end_headers()


port = int(os.environ.get("PORT", "8080"))
HTTPServer(("", port), NoCacheHandler).serve_forever()
PY
