# Future plan: a native iPhone app

Not started. The web app stays as it is until this is picked up.

## What was decided

- A native Swift app, not a wrapper round the web app.
- Shared through TestFlight with internal testers only (no Apple review). The app would carry film
  songs, so don't invite external testers without rethinking that.
- Proposed, not yet confirmed: its own private repo (`riyaz-ios`), so the website stays up.

## Why

Better sound (slowing down and shifting key), everything usable offline, and audio that keeps
playing with the screen locked.

## Order of work

1. Recordings: songs, pitch graph, pads, lyrics and meanings, speed and key, offline, screen stays on.
2. Pads, harmonium, tanpura and tabla.
3. Sing, with live pitch from the microphone.
4. Practice and Library.

## Libraries

- Speed and key: `AVAudioUnitTimePitch`, in place of `deck.js` and `pitchshift.js`.
- Pads and tanpura: `AVAudioEngine`.
- Live pitch: port the current method first, then try a neural model through Core ML on the same
  recordings and keep whichever is more accurate.
- Raga detection: no library known. Port the note finder's logic.
- Adding songs (voice separation and pitch): keep doing it on the Mac with `tools/library/add.py`.

## Needed before starting

- Xcode, then `sudo xcode-select -s /Applications/Xcode.app`.
- Apple Developer Program membership ($99 a year), needed to upload to TestFlight.
