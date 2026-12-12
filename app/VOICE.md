# Reading answers aloud

A play button on each answer reads it aloud, like Claude. Tap to play, tap again to stop; one thing plays at a time,
and sending a new question stops it. Played audio is kept in this browser (OPFS, an `audio` workspace keyed by provider, voice
and words), so a replay is free and offline.

## Two kinds of voice

**Bring your own: Speechify.** Their cloud voices, your key, their billing. The key lives where serve.mjs runs
(`EODB_SPEECHIFY_KEY`, from platform.speechify.ai/api-keys — the free tier works),
never in the page. The page asks `/tts/speak` — same origin, or a pocket device over https with the bridge key — and the server
calls `api.speechify.ai/v1/audio/speech` with the key. What is spoken leaves the device, over https, billed per character:
the cache exists partly so a replay costs nothing twice.

Your Speechify *app* subscription does not include this: the API is a separate product with its own key.

**Open and on this device: Kokoro and Piper.** No key, no billing, nothing leaves. Kokoro-82M (Apache-2.0) is the quality
default; Piper (per-voice licenses) is tiny and speaks the most languages. Both run through sherpa-onnx on the machine serve.mjs
runs on — the pocket device, when the page reaches one. Installed with:

```
node app/vendor/tts/install.mjs --from <folder or https tarball>   # a kokoro or piper voice pack
node app/vendor/tts/install.mjs --check                             # engine and voices present, and which
```

Two known-good packs (both proven on this machine):

- kokoro-en-v0_19 (82M params): https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/kokoro-en-v0_19.tar.bz2
- vits-piper-en_US-lessac-medium: https://github.com/k2-fsa/sherpa-onnx/releases/download/tts-models/vits-piper-en_US-lessac-medium.tar.bz2

Nothing is fetched unless named; what is installed is smoke-tested (one sentence through the real engine) and refused if it
produces no audio. Voices and the engine live in `app/vendor/tts/` (gitignored, like the OpenCode binary). Without an
installed voice the open providers answer plainly with the installer command instead of failing.

## Choosing

The Voice panel (the speaker chip in the chat header): provider, voice (Kokoro number, Piper name, or Speechify voice),
where it is spoken (`/tts`, or a pocket device over https), and the key for a pocket device (the bridge key). The choice is
kept in this browser only. Speechify without a key — on the page or on the server — is refused by name, not with silence.

## Proving it

- `node app/e2e/browser-agent.mjs` drives the whole voice path in real Chrome against a fake Speechify: the panel, pairing,
  cookie auth without a page key, the key travelling only to Speechify, fetch-once then cache replay, idle button at the end.
- `node --test app/test/tts.test.mjs app/test/tts-local.test.mjs app/test/vendor-tts.test.mjs app/test/tts-route.test.mjs`:
  the client seam, local dispatch with faked engines, the installer, and the server route.
- The open stack itself is proven live: Kokoro at 0.68x realtime and Piper at 0.08x on this machine's CPU.

## Limits

- A cloud voice hears the words. Fine for answers; think before it reads anything else aloud.
- Speechify bills per character; the OPFS cache is the throttle.
- Local voices read text, not markup: code blocks go in as (code omitted).
- One voice at a time, no highlighting yet: play/stop, not karaoke.
