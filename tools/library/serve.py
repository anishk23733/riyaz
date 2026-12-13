"""Serve the app locally, with byte ranges so long recordings can be scrubbed.

  python3 tools/library/serve.py [port]     then open http://localhost:8000
"""
import array, http.server, os, re, subprocess, sys, tempfile, threading, wave
from concurrent.futures import ThreadPoolExecutor
from functools import partial
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

ROOT = Path(__file__).resolve().parents[2]
SHIFTED = Path(tempfile.gettempdir()) / 'riyaz-shift'  # pitch-shifted copies, remade if cleared
RATE, FADE = 32000, 0.03  # of the copies; seconds of overlap where the pieces are joined
locks = {}


def piece(path, factor, start, length):
    """Raw 16-bit mono of `length` seconds from `start`, moved by `factor` in pitch at the same speed."""
    out = subprocess.run(
        ['ffmpeg', '-v', 'error', '-ss', f'{start:.3f}', '-t', f'{length:.3f}', '-i', path, '-ac', '1', '-af',
         f'aresample={RATE},asetrate={RATE * factor:.0f},aresample={RATE},atempo={1 / factor:.6f}',
         '-f', 's16le', '-'], check=True, capture_output=True).stdout
    samples = array.array('h', out[:len(out) // 2 * 2])
    want = round(length * RATE)  # exactly, or the joins would add up to a drift
    del samples[want:]
    samples.extend([0] * (want - len(samples)))
    return samples


def render(path, semitones, out):
    """The whole recording shifted, its pieces converted side by side on every core."""
    seconds = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path],
                                   check=True, capture_output=True, text=True).stdout)
    n = max(1, min(os.cpu_count() or 4, int(seconds // 30)))
    size, factor = seconds / n, 2 ** (semitones / 12)
    with ThreadPoolExecutor(n) as pool:
        pieces = list(pool.map(lambda k: piece(path, factor, k * size, size + (FADE if k < n - 1 else 0)), range(n)))
    joined, over = pieces[0], round(FADE * RATE)
    for nxt in pieces[1:]:
        for i in range(over):
            x = i / over
            joined[i - over] = int(joined[i - over] * (1 - x) + nxt[i] * x)
        joined.extend(nxt[over:])
    part = out.with_suffix('.part')
    with wave.open(str(part), 'wb') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(joined.tobytes())
    part.replace(out)


def shifted(path, semitones):
    """A copy of a recording moved by some semitones, made once."""
    st = os.stat(path)
    out = SHIFTED / f'{Path(path).stem}-{st.st_size}-{int(st.st_mtime)}-{semitones:+d}.wav'
    with locks.setdefault(out.name, threading.Lock()):
        if not out.exists():
            SHIFTED.mkdir(exist_ok=True)
            render(path, semitones, out)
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
