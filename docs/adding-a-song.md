# Adding a song to Recordings

Follow all of these steps. `add.py` does the audio and pitch work, but its Sa is often wrong and
it knows nothing about ragas.

**Before you start:** this repo is public and `main` is served by GitHub Pages, so pushing a song
publishes its audio. Add only the songs the owner asked for.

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
`audio.m4a`, `voice.m4a`, `music.m4a` (the song without the voice), `guide.m4a` (the music with
the voice about 10 dB down, for **Sing**; `tools/library/guide.py` remakes it), `pitch.json` and the
`index.json` entry, and for film songs look for
timed lyrics.

- YouTube sometimes answers `HTTP Error 403`. Run it again, up to about four times.
- If YouTube answers "Sign in to confirm you're not a bot", download the audio yourself with the
  owner's Chrome sign-in (only with their OK), give `add.py` the file instead of the link, then put
  the link in the entry's `"source"`:
  `uvx --from "yt-dlp[default]" yt-dlp --cookies-from-browser chrome --js-runtimes node -f bestaudio -o "<title>.%(ext)s" "<link>"`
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
| `meaning` | Optional link to the English translation the meanings were checked against. |
| `lrc` | `{"id": <lrclib.net id>, "shift": <seconds>}`, sometimes with `shifts`. See step 6. |

## 5. Check the highest note

The list and the player show the highest note sung; the owner uses it to choose how far to shift
the song down. It counts a note held 0.3 s or adding up to 1.5 s (`highest()` in `recordings.js`).
Check it against `pitch.json`: a duet shows the higher singer's note, and backing voices or
instruments that leak into the voice track can fool it. Tell the owner when the number is probably
not the lead singer's.

## 6. Lyrics and meaning

For every new film song, add `lyrics/<folder>.lrc`, where `<folder>` is the last part of its
library ID. Time the lines against the actual recording, then add a concise English meaning
after each sung line, separated by one literal tab. Write the meaning in your own words.
Use a reliable translation for the same song and version as a reference, and link it in
`meaning`. Keep meanings on repeated lines as well. Leave instrumental markers and
wordless syllables without an English gloss.

The app uses this file on desktop and mobile and displays the meaning in smaller text under
its lyric. It keeps a copy of every song's file from the first time Recordings is opened, for when a
file can't be fetched. The [LRCLIB](https://lrclib.net) record and shift are a fallback when there
is no file.

**To fix what's on screen, edit the stamps in `lyrics/<folder>.lrc`**; they are on the recording's
own clock. A stamp with no words ends the line before it. Changing these files needs no `sw.js`
bump. Check each line, not just the first few: compare where its words are heard in `voice.m4a`
(word timestamps from `mlx-whisper`, or forced alignment) with its stamp, and look for singing that
has no line. Repeated refrains are easy to miss.

### Who sings

Start a line with `{M}`, `{F}`, `{MF}` (both together) or `{C}` (a chorus) for who sings it. It holds
for the following lines until the next tag, so a song with one singer needs one tag, on its first
line. The app shows the label where the voice changes. Tag every song, solo ones included.

```
[00:16.54]{M}Oh, rangrez	Oh, dyer.
[01:24.30]{F}Apne hi rang mein mujhko rang de	Dye me in the color that is yours alone.
```

In a duet, find who sings each line from a source that marks the parts (Genius usually does), and
check every line with `uv run tools/library/voices.py <folder>`, which scores the voice (PANNs' AudioSet "Male singing" and
"Female singing" on `voice.m4a` over each line) agrees with Genius where it names a singer, and
pitch alone does not (male film singers often sing as high as the female part). Where both scores are
low or close, listen.

### Half-lines for Practice

Practice (Recordings → Practice) plays each lyric line as one phrase, from the breath nearest its
stamp to the next line's, and never splits a line by itself: which words fall either side of a
breath can't be told from the audio. A line with a comma or a natural half (*Kaahe khafa aise, |
chulbul se bulbul?*) needs that point marked by hand: put `<m:ss.xx>` where the second half starts,
the moment its first word begins (the time below is only an example).

```
[01:46.72]काहे ख़फ़ा ऐसे, <01:49.30>चुलबुल से बुलबुल?	Little songbird, why are you cross with Chulbul?
```

Take the time from word timestamps (`mlx-whisper` with `word_timestamps=True`), then move it to
the dip in the voice's `level` in `pitch.json` nearest the word's start. Whisper's times are rough:
after a held note it often starts the next word up to 1.5 s early (it stretches the word over the
note), and it drops repeated phrases, so for those use the dip near the half's share of the line.
The app's own cut finds the quietest moment within 0.4 s of the mark, and starts each phrase 0.12 s
early, so a mark close to the word is enough. A lone word either side ("Oh,", "Yaara,") isn't worth
its own phrase: leave it unmarked. Mark every line that has a comma. Mark a line longer than about 6 s where
the singer breathes between 30% and 80% of the way through: at a natural half, or before an ending
held and ornamented on its own (*Ye kaali raat jakad | loon*, *…tumse | na jaane kyoon*). Check the
word after the breath really starts there (within about 0.4 s): a dip inside a word is a consonant.
A line sung in one breath stays whole. Repeated lines need their own marks, split at the same word. Wordless singing (an aalap) needs nothing:
it is cut at breaths and at the notes the singer rests on, and listed as aalap.

The line stamps matter as much: a stamp more than about half a second off makes Practice start the
line in the wrong place, so check each one against a dip in `level`, not only by ear.

### The fallback record

`add.py` picks a record and reports how much of the singing its lines cover and how many start on
it. A good match is above about 80% covered with nearly every line on the singing. Lower numbers
(Deewaana Deewaana 62%, Tum Se Hi 69%, Kabira 64% of lines) mean missing or mistimed lines: say so
to the owner. These numbers come from the pitch track, so still listen.

- **Find them again, or for songs with none:** `python3 tools/library/lyrics.py` (`--dry-run` to
  preview). It only looks at records that name the title and either the film or a singer, so spell
  those as the official release does. `--all` chooses every song's again and overwrites hand fixes:
  don't use it for one song.
- **Early or late:** change `lrc.shift` (seconds added to every line). Phones pick this up without
  downloading the words again.
- **Right at first, then early or late from some point:** the record was timed to another edit. Add
  `"shifts": [[from, shift], …]`: from `from` seconds (on the record's own clock) lines move by that
  `shift` instead (Jag Ghoomeya: `[[190, 4.8]]`, after the second interlude).
- **Don't trust the numbers alone:** those `add.py` prints can look perfect for a bad record
  (Dagabaaz Re: "100% covered", most lines 5 s or more out).
- **A clip** (`--start`/`--end`) is matched to its place in the full song, so the shift is large and
  negative (Maskara: about -151). If you change `--start`, find its lyrics again.
- **Wrong or poor record:** `https://lrclib.net/api/search?q=<title>+<film>` lists others. Use one
  with `syncedLyrics`, put its `id` in `lrc.id`, and set the shift by ear.
- **Script:** Roman records are preferred. Hindi, Punjabi and Tamil script is converted on the phone
  by `romanize.js`, so nothing needs doing. It goes by rules: fix a common misspelling in its
  `WORDS` list. Any other script is shown as it is; tell the owner.

**`meaning` link:** the reference translation, kept in the entry for reference; the app no longer shows a button for it.

## 7. Try it

```sh
python3 tools/library/serve.py      # http://localhost:8000
```

Unregister the service worker first if the app looks old. Check: the song is listed and found by
search; it plays; ½× is slower and in the **same key**; **Voice** works; the pads and highest note
look right; **Instrumental** plays the song with the voice taken out.

Then check it upright, on a phone or in the browser's device view at 390 × 844 (a desktop window
can't be made that narrow). Dismiss the Install card first: it covers the controls.

- The lyrics keep time, and are in Roman letters.
- The English meaning sits beneath each sung line and matches that line, including repeats.
- Tapping a line jumps to it; **Loop line** goes round it; the notes on the graph make sense from
  that Sa (nonsense there often means the Sa is wrong).
- The pads show only the notes in use, plus Sa, which is always there.
- **Practice**: each phrase starts just before its first word and ends after its last; marked
  half-lines split where marked, with the right words on each half; the aalap is in pieces of a few
  seconds.

## 8. Publish

```sh
git pull --rebase --autostash           # other sessions work here too
git add library/index.json library/film/<title> lyrics/<title>.lrc
git commit -m "Library: <title>"
git push
```

Songs need no `sw.js` version bump (`library/` is not cached by it). Any code change does. Pages
takes a few minutes: confirm the song is in
<https://anishk23733.github.io/riyaz/library/index.json> before saying it is live.

## Long recordings (over 15 minutes)

Slowing or shifting decodes audio in the browser. A long file is only decoded a minute at a time if
it is a constant-bitrate MP3, and `add.py` writes m4a, so convert all three files and set `"ext": "mp3"`
in the entry (then delete the m4a files):

```sh
for f in audio voice music; do ffmpeg -i $f.m4a -ac 1 -c:a libmp3lame -b:a 96k $f.mp3; done
```

If you have the original download, convert from that.

## Songs without an instrumental

Songs added before `music.m4a` existed get it with
`PYTORCH_ENABLE_MPS_FALLBACK=1 uv run tools/library/music.py [library/<folder>]` (every song
without one if no folder is given), which separates the saved `audio` again. Then set
`"music": true` in its entry: the **Instrumental** button only shows for entries that have it.

## Changing the pitch tracker

`uv run tools/library/add.py --retrack library/<folder>` rebuilds `pitch.json` from the saved voice.

`pitch.json` also holds the voice's loudness (`level`), which Practice uses to tell a breath from a
consonant. `add.py` writes it; `python3 tools/library/level.py [library/<folder>]` adds it to songs
that don't have it, without tracking the pitch again.
