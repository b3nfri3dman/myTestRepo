# YT Gist — YouTube transcript & summary app

A phone app (Expo / React Native) that takes a YouTube link, pulls the video's
transcript, and uses Claude to produce a digest: the gist, what it's about,
processes & how-tos, ideas & themes, and interesting tidbits — plus the full
timestamped transcript.

## How it works

1. **Transcript** — the app calls YouTube's own caption endpoints directly from
   the phone (React Native isn't subject to browser CORS), so no server is
   needed. It prefers manually-authored English captions, falling back to
   auto-generated ones.
2. **Paste mode** — if a video has no captions, switch to **Paste transcript**
   and paste text you copied while watching (YouTube's "Show transcript" panel
   works well for this).
3. **Summary** — the transcript is sent to the Claude API (`claude-opus-4-8`)
   using *your* Anthropic API key, which is stored only on the device in the
   platform secure store (Keychain / Keystore).

## Running it

```bash
npm install
npx expo start
```

Then scan the QR code with the **Expo Go** app on your phone
(iOS App Store / Google Play), or press `a`/`i` to launch an emulator.

On first launch the app asks for an Anthropic API key — create one at
[console.anthropic.com](https://console.anthropic.com/settings/keys).

## Project layout

| File | Purpose |
|---|---|
| `App.tsx` | UI: link/paste input, settings modal, digest + transcript views |
| `src/youtube.ts` | Video-ID parsing, caption-track discovery, transcript download |
| `src/summarize.ts` | Claude API call that produces the digest |
| `src/storage.ts` | Secure on-device storage for the API key |

## Notes & limitations

- YouTube's unofficial caption endpoints can change; if link mode stops
  working, paste mode always works.
- Very long videos are fine — the model's context window comfortably fits
  multi-hour transcripts.
- The API key is used directly from the device. Don't share builds of this app
  with your key baked in; each user should enter their own.
