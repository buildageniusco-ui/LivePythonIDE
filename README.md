# Live Python IDE • Build A Genius

A browser-based collaborative Python editor for phones, tablets and computers. The workspace starts empty: open local Python files or create a file. Create a private room and share its invite link for live code editing. In a live room either participant can run a program; both see the same terminal output, can answer interactive input prompts, and can request Stop. Only one browser executes the room’s program at a time. Supported Tkinter GUIs are mirrored to both devices, including phone previews; either participant can type into Entry widgets and submit button actions. Submitted inputs and resulting GUI changes are synchronized; unsubmitted text is a local draft. Both can download individual files or a project ZIP. Select a file and click **Delete file**, then confirm. A room deletion is synchronized to both devices; a solo deletion affects only the current workspace. Conflicting unsaved edits can be downloaded or restored explicitly. Solo workspaces remain independent.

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
- `backend/migrations/0001_shared_terminal.sql`: adds shared terminal execution, prompt/input and stop state.
- `backend/migrations/0002_file_deletion.sql`: adds versioned file deletion.
- `backend/migrations/0003_shared_gui.sql`: adds shared GUI snapshots and an acknowledged interaction queue.
- `backend/wrangler.toml`: example worker configuration. Replace the placeholder D1 database ID with your own if deploying a separate backend; apply all migrations in sequence and update `API_BASE` in `index.html`.

No lesson files are preloaded. No room access tokens, passwords or server credentials are included. Room links grant access to the shared code, so share them only with intended participants.

Python runs in each browser, requiring internet access to load the runtime initially. Tkinter support covers the limited widget set used in the original chatbot exercise rather than the full desktop library. GUI previews and terminal text are shared in a room. Keep the executing browser open; Python and Tkinter callbacks run there.

## Web projects (HTML, CSS and JavaScript)

Open or create `index.html`, `style.css` and `script.js`. Reference CSS using `<link rel="stylesheet" href="style.css">` and JavaScript using `<script src="script.js" defer></script>`. Click **Run preview** from an HTML, CSS or JS file. The Web preview displays the rendered, interactive page in the output panel. Use Run preview to reload, Stop preview to close it, or opt into Auto refresh for live source changes, and expand JavaScript console to view logs and errors. Phones switch to full preview automatically. Both room members can preview the shared project independently; interactions within the webpage are not synchronized.

The sandboxed browser preview supports plain client-side projects, local stylesheet and classic script links (including deferred scripts). It does not provide npm, a development server, backend services or a module bundler; relative JavaScript module imports and local fetch requests are not supported. External resources depend on browser cross-origin policies.

## Clear a workspace or file group

Click the small trash icon next to **Python files**, **Web files** or **Data files** to clear that category. Click the Explorer trash icon or press **Alt + Shift + X** to clear the whole workspace. Confirm the file list first; you may download a ZIP backup. Room deletions are synchronized and use an atomic revision check to protect partner edits. Original files on your device are not removed.
