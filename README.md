# Live Python IDE • Build A Genius

A browser-based collaborative Python editor for phones, tablets and computers. The workspace starts empty: open local Python files or create a file. Create a private room and share its invite link for live code editing. Participants can run programs independently and download individual files or a project ZIP.

## Hosting

This repository is prepared for GitHub Pages. To publish the frontend, use **Settings → Pages → Deploy from a branch → main → / (root)**. The expected project URL is:

https://buildageniusco-ui.github.io/LivePythonIDE/

The existing hosted IDE is also available at https://bag-python-live.build-a-geni-9646.chatgpt.site/.

The GitHub frontend connects to that hosted IDE's existing room API; both frontends can join the same live rooms. The API is necessary for edits to synchronize between devices. GitHub Pages itself only serves static files and cannot run the shared-room database.

## Files

- `index.html`: editor UI, styles, collaboration client, file upload/download.
- `runner.js`: browser Python worker (Pyodide; interactive input, NLTK and limited Tkinter widget compatibility).
- `coi-sw.js`: optional cross-origin isolation service worker for interactive input on static hosting; browsers that cannot enable it offer pre-entered terminal input.
- `.nojekyll`: serves the project as plain static assets.
- `backend/worker.js`: room API source for optional separate hosting.
- `backend/migrations/0000_rooms.sql`: D1 room/file/participant database schema.
- `backend/wrangler.toml`: example worker configuration. Replace the placeholder D1 database ID with your own if deploying a separate backend; apply the migration and update `API_BASE` in `index.html`.

No lesson files are preloaded. No room access tokens, passwords or server credentials are included. Room links grant access to the shared code, so share them only with intended participants.

Python runs in each browser, requiring internet access to load the runtime initially. Tkinter support covers the limited widget set used in the original chatbot exercise rather than the full desktop library.
