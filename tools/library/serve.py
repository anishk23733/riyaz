"""Serve the app locally, with byte ranges so long recordings can be scrubbed.

  python3 tools/library/serve.py [port]     then open http://localhost:8000
"""
import http.server, os, re, sys
from functools import partial
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


class Handler(http.server.SimpleHTTPRequestHandler):
    # Python guesses a type browsers don't play for .m4a
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, '.m4a': 'audio/mp4'}

    def send_head(self):
        self.left = None
        m = re.match(r'bytes=(\d*)-(\d*)$', self.headers.get('Range', ''))
        path = self.translate_path(self.path)
        if not m or not any(m.groups()) or not os.path.isfile(path):
            return super().send_head()
        size = os.path.getsize(path)
        a, b = m.groups()
        start = int(a) if a else max(0, size - int(b))
        end = min(int(b), size - 1) if a and b else size - 1
        if start > end:
            self.send_error(416)
            return None
        f = open(path, 'rb')
        f.seek(start)
        self.left = end - start + 1
        self.send_response(206)
        self.send_header('Content-Type', self.guess_type(path))
        self.send_header('Content-Range', f'bytes {start}-{end}/{size}')
        self.send_header('Content-Length', str(self.left))
        self.end_headers()
        return f

    def copyfile(self, src, out):
        if self.left is None:
            return super().copyfile(src, out)
        while self.left > 0:
            chunk = src.read(min(65536, self.left))
            if not chunk:
                break
            out.write(chunk)
            self.left -= len(chunk)

    def end_headers(self):
        self.send_header('Accept-Ranges', 'bytes')
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()


class Server(http.server.ThreadingHTTPServer):
    def handle_error(self, request, client_address):
        if not isinstance(sys.exc_info()[1], (BrokenPipeError, ConnectionResetError)):
            super().handle_error(request, client_address)


port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
print(f'http://localhost:{port}')
Server(('127.0.0.1', port), partial(Handler, directory=str(ROOT))).serve_forever()
