Voices live here, installed, never fetched by the app itself.

Put one here with: node app/vendor/tts/install.mjs --from <folder or https tarball>
Ask what is here with: node app/vendor/tts/install.mjs --check

models/ holds the voice packs (kokoro: model.onnx + voices.bin + tokens.txt; piper: <name>.onnx + tokens.txt),
voices.json says which is which, and node_modules/ holds the speech engine (sherpa-onnx + piper-phonemize).
All three are machine-local installs — about 60-320 MB per voice — and gitignored like the OpenCode binary.
What the page offers lists only what is installed; asking without any answers plainly with this command.
