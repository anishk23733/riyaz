# Adding a song to Recordings

Follow all of these steps. `add.py` does the audio and pitch work, but its Sa is often wrong and
it knows nothing about ragas.

**Before you start:** this repo is public and `main` is served by GitHub Pages, so pushing a song
publishes its audio. Add only the songs the owner asked for. Never commit lyrics or translations.

## 1. Collect

- A YouTube link to the official upload.
- Film, singer(s) and title.
- Which part is wanted. For "only the male part" and the like, find where it really starts and
  ends from the whole song (run it in full first, then look at where the voice is and how high it
  is). A guessed time can cut off part of it.
- The published key or Sa, and the raga or thaat if anyone names one. Search online and keep the
  links to show the owner. What the owner tells you overrides anything online.

## 2. Run

Needs `uv` and `ffmpeg`. One song at a time: each run rewrites `library/index.json`.

```sh
# film song
uv run tools/library/add.py "<link>" --film "Film" --artist "Singer" --title "Song" \
  [--sa F#] [--start 2:11] [--end 2:59]

# Hindustani performance (raga spelled as in ragas.js)
uv run tools/library/add.py "<link>" --artist "Artist" --raga "Todi (Miyan ki)" [--title "..."]
```

It takes a few minutes: download, separate the voice (demucs), track its pitch (RMVPE), write
`audio.m4a`, `voice.m4a`, `pitch.json` and the `index.json` entry, and for film songs look for
timed lyrics.

- YouTube sometimes answers `HTTP Error 403`. Run it again, up to about four times.
- A demucs error about the GPU (`MPS`) is handled: it carries on using the CPU.
- A second run of the same title makes `<title>-2`. To redo a song, delete its folder and entry
  first. An entry's `id` must be its folder under `library/`.

## 3. Check the Sa (do not skip)

`add.py` prints `Likely keys`. Compare with what you found:

- A minor song is often detected as its relative major, or as the key a fifth away (this happened
  with Gehra Hua: D for G; and Maskara: G for E).
- The notes should make sense from that Sa: usually seven or fewer, and matching the raga or thaat
  if one is known. Lots of komal and shuddh pairs suggests the Sa is wrong.
- If the sources disagree or say nothing, tell the owner the Sa is unconfirmed.

To correct it, edit the entry: `"sa"` (0 = C, 1 = C#, … 11 = B) and `"key"` (e.g. `"F♯ major"`).
The pitch data does not change.

## 4. Fill in the entry

Fields for a film song in `library/index.json`:

| Field | Meaning |
|---|---|
| `raga` | Stays `""` for film songs. |
| `raag` | The established or closest raga, spelled as in `ragas.js` (e.g. `Madhmad Sarang`). Gives the **Set** raga button, and its thaat. |
| `thaat` | A thaat from `THAATS` in `ragas.js`, without the word "thaat". Only needed with no `raag`; if neither is set the app picks the closest thaat from the notes. |
| `near` | The label in the list: the raga, or "Bilawal thaat". Only what a source or the owner said; note a weak source, e.g. "(one lyrics site)". |
| `meaning` | Optional link to an English translation on another site. |
| `lrc` | `{"id": <lrclib.net id>, "shift": <seconds>}`. See step 6. |

## 5. Check the highest note

The list and the player show the highest note sung; the owner uses it to choose how far to shift
the song down. It counts a note held 0.3 s or adding up to 1.5 s (`highest()` in `recordings.js`).
Check it against `pitch.json`: a duet shows the higher singer's note, and backing voices or
instruments that leak into the voice track can fool it. Tell the owner when the number is probably
not the lead singer's.

## 6. Lyrics

Read what `add.py` reported: coverage of the singing and share of lines starting on it. Then listen
in the app. If the lines are early or late, change `lrc.shift` (seconds added to every line). To
search for songs that have none: `python3 tools/library/lyrics.py` (`--dry-run` to preview). Do not
use `--all` for one song, as it chooses every song's again. If you change a song's `--start`, find
its lyrics again.

## 7. Try it

```sh
python3 tools/library/serve.py      # http://localhost:8000
```

Unregister the service worker first if the app looks old. Check: the song is listed and found by
search; it plays; ½× is slower and in the **same key**; **Voice** works; the pads and highest note
look right; with the phone upright the lyrics keep time.

## 8. Publish

```sh
git pull --ff-only                       # other sessions work here too
git add library/index.json library/film/<title>
git commit -m "Library: <title>"
git push
```

Songs need no `sw.js` version bump (`library/` is not cached by it). Any code change does. Pages
takes a few minutes: confirm the song is in
<https://anishk23733.github.io/riyaz/library/index.json> before saying it is live.

## Long recordings (over 15 minutes)

Slowing or shifting decodes audio in the browser. A long file is only decoded a minute at a time if
it is a constant-bitrate MP3, and `add.py` writes m4a, so convert both files and set `"ext": "mp3"`
in the entry (then delete the m4a files):

```sh
for f in audio voice; do ffmpeg -i $f.m4a -ac 1 -c:a libmp3lame -b:a 96k $f.mp3; done
```

If you have the original download, convert from that.

## Changing the pitch tracker

`uv run tools/library/add.py --retrack library/<folder>` rebuilds `pitch.json` from the saved voice.
