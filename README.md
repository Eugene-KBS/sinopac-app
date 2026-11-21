# 永豐帳務 — a private-data banking PWA shell

A small, dependency-free progressive web app that shows Bank SinoPac card and deposit status on a phone home screen.

**This repository contains no personal data.** It is only the app shell:

- The real data lives in a separate private repository as one encrypted file
  (ECDH P-256 -> HKDF-SHA256 -> AES-256-GCM, AAD `sp-app-v1`).
- On first run the app asks for a setup code (`SP1.…`, the decryption key) and a fine-grained GitHub token
  (Contents read, Issues read/write on the private data repo). Both are stored only on that device
  (`localStorage`); decryption happens in the browser with WebCrypto.
- `demo-data.json` is fictional sample data ("看示範") so the interface can be previewed without a key.
- A strict Content-Security-Policy limits network access to this site and `api.github.com`.
- Push: the app registers a Web Push subscription by opening an issue (`sp-sub` / `sp-unsub`) in the private repo.

Files: `index.html`, `app.js`, `crypto.js`, `style.css`, `sw.js` (offline shell cache, push), `manifest.webmanifest`, `icons/`.

Local test: serve the folder and open `/?local=1` with `_local/data.enc.json` and `_local/setup.txt` (folder is git-ignored).
Pages is served from the `main` branch root.
