// term-list.mjs: written by `node app/installs.mjs --write` from the catalog there. Do not edit by hand.
export const LIST = [
  {"name":"Web app","note":"Run","cmd":"sh ~/FoldbaseBox/term-box.sh 'cd ~/Foldbase && node app/serve.mjs 8852'"},
  {"name":"Browser extension","note":"Install","cmd":"sh ~/FoldbaseBox/term-box.sh 'cd ~/Foldbase && node extension/package.mjs'"},
  {"name":"Headless node","note":"Run","cmd":"sh ~/FoldbaseBox/term-box.sh 'printf '\\''Passphrase: '\\''; stty -echo; read -r PW; stty echo; echo; cd ~/Foldbase && node app/headless.mjs --dir ./node --passphrase \"$PW\" --routes relay:https://RELAY'"},
  {"name":"Projection server","note":"Run","cmd":"sh ~/FoldbaseBox/term-box.sh 'npx -y -p github:scores-patch-points/Foldbase foldbase serve'"},
  {"name":"Blind relay","note":"Run","cmd":"sh ~/FoldbaseBox/term-box.sh 'cd ~/Foldbase && node app/relay.mjs 8853 0.0.0.0'"},
  {"name":"Reticulum bridge","note":"Run","cmd":"sh ~/FoldbaseBox/term-box.sh 'cd ~/Foldbase && node app/reticulum/serve.mjs --rns-config ~/.reticulum'"},
  {"name":"Reticulum for the web app","note":"Install","cmd":"sh ~/FoldbaseBox/term-box.sh 'python3 -m venv ~/python && ~/python/bin/pip install rns'"},
  {"name":"LXMF daemon","note":"Install","cmd":"sh ~/FoldbaseBox/term-box.sh 'python3 -m venv ~/python && ~/python/bin/pip install rns lxmf'"},
];
