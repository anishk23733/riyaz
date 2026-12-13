"""Serve the app locally, with byte ranges so long recordings can be scrubbed.

  python3 tools/library/serve.py [port]     then open http://localhost:8000
"""
import http.server, os, re, subprocess, sys, tempfile, threading
from functools import partial
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[2]
SHIFTED = Path(tempfile.gettempdir()) / 'riyaz-shift'  # pitch-shifted copies, remade if cleared
rendering = threading.Lock()


def shifted(path, semitones):
    """A copy of an mp3 moved by some semitones at the same speed, made once."""
    st = os.stat(path)
    out = SHIFTED / f'{Path(path).stem}-{st.st_size}-{int(st.st_mtime)}-{semitones:+d}.mp3'
    with rendering:
        if not out.exists():
            SHIFTED.mkdir(exist_ok=True)
            rate, factor = 44100, 2 ** (semitones / 12)
            part = out.with_suffix('.part.mp3')
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', path, '-af',
                            f'aresample={rate},asetrate={rate * factor:.0f},aresample={rate},atempo={1 / factor:.6f}',
                            '-b:a', '96k', str(part)], check=True)
            part.replace(out)
    return str(out)


class Handler(http.server.SimpleHTTPRequestHandler):
    def send_head(self):
        self.left = None
        m = re.match(r'bytes=(\d*)-(\d*)$', self.headers.get('Range', ''))
        path = self.translate_path(self.path)
        shift = parse_qs(urlsplit(self.path).query).get('shift', [''])[0]
        if re.fullmatch(r'[+-]?[1-7]', shift) and path.endswith('.mp3') and os.path.isfile(path):
            try:
                path = shifted(path, int(shift))
            except (OSError, subprocess.CalledProcessError):
                self.send_error(500, 'Could not change the pitch')
                return None
            if not m or not any(m.groups()):
                return self.whole(path)
        elif not m or not any(m.groups()) or not os.path.isfile(path):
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

    def whole(self, path):
        f = open(path, 'rb')
        self.send_response(200)
        self.send_header('Content-Type', self.guess_type(path))
        self.send_header('Content-Length', str(os.path.getsize(path)))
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
