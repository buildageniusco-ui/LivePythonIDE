# Live Python IDE • Build A Genius

A browser-based collaborative Python editor for phones, tablets and computers. The workspace starts empty: open local Python files or create a file. Create a private 5-character room code and share it for live code editing. In a live room either participant can run a program; both see the same terminal output, can answer interactive input prompts, and can request Stop. Only one browser executes the room’s program at a time. Supported Tkinter GUIs are mirrored to both devices, including phone previews; either participant can type into Entry widgets and submit button actions. Submitted inputs and resulting GUI changes are synchronized; unsubmitted text is a local draft. Both can download individual files or a project ZIP. Select a file and click **Delete file**, then confirm. A room deletion is synchronized to both devices; a solo deletion affects only the current workspace. Conflicting unsaved edits can be downloaded or restored explicitly. Solo workspaces remain independent.

## Hosting

The frontend is static and intended for `https://buildagenius.com/LIVEIDE/` (Bluehost). GitHub Pages can also serve it. Live rooms use the dedicated `liveide-4f6ca` Firebase Realtime Database on the Spark plan; Anonymous Authentication must be enabled and `database.rules.json` published once. No Firebase Cloud Functions or admin credentials are used. Only an authenticated client knowing a valid room code can access a non-expired room; the code is a bearer capability (not a user identity). Rooms expire after approximately 24 hours; expired data is not automatically deleted. Do not store passwords or private information in shared workspaces. Existing rooms from the former hosted API are not migrated.

## Files

- `index.html`: editor UI, styles, collaboration client, file upload/download.
- `runner.js`: browser Python worker (Pyodide; interactive input, NLTK and limited Tkinter widget compatibility).
- `coi-sw.js`: optional cross-origin isolation service worker for interactive input on static hosting; browsers that cannot enable it offer pre-entered terminal input.
- `firebase-room.mjs`: Firebase anonymous authentication and atomic Realtime Database transport.
- `room-state.mjs`: shared file and terminal transaction protocol.
- `database.rules.json`: matching one-time RTDB rules (publish only to the dedicated LiveIDE database).
- `room-state.test.mjs`: run `node --test room-state.test.mjs`.
- `.nojekyll`: serves the project as plain static assets.
- `backend/worker.js`: legacy room API source retained for reference; no longer used by the frontend.
- `backend/migrations/0000_rooms.sql`: D1 room/file/participant database schema.
- `backend/migrations/0001_shared_terminal.sql`: adds shared terminal execution, prompt/input and stop state.
- `backend/migrations/0002_file_deletion.sql`: adds versioned file deletion.
- `backend/migrations/0003_shared_gui.sql`: adds shared GUI snapshots and an acknowledged interaction queue.
- `backend/wrangler.toml`: example worker configuration. Replace the placeholder D1 database ID with your own if deploying a separate backend; apply all migrations in sequence and update `API_BASE` in `index.html`.

Any file extension can be uploaded; binary files are preserved byte-for-byte in downloads and Python. Images and other local media can be referenced in HTML and CSS previews. Each upload is limited to 2 MiB, subject to browser device storage and the shared Firebase state limit (6 million encoded characters including metadata; project data capped at 5.5 million to reserve space for collaboration). Large shared projects may need smaller/compressed images. Larger state transfers consume more Firebase Spark bandwidth; prefer optimized images for repeated live editing. Publish the updated 6 million-character database rule once. Five-character codes are easier to guess than older twelve-character codes; do not share sensitive files. Existing twelve-character codes remain joinable.

No lesson files are preloaded. No room access tokens, passwords or server credentials are included. Room codes grant access to the shared code, so share them only with intended participants.

Python runs in each browser, requiring internet access to load the runtime initially. Tkinter support covers the limited widget set used in the original chatbot exercise rather than the full desktop library. GUI previews and terminal text are shared in a room. Keep the executing browser open; Python and Tkinter callbacks run there.

## Web projects (HTML, CSS and JavaScript)

Open or create `index.html`, `style.css` and `script.js`. Reference CSS using `<link rel="stylesheet" href="style.css">` and JavaScript using `<script src="script.js" defer></script>`. Click **Run preview** from an HTML, CSS or JS file. The Web preview displays the rendered, interactive page in the output panel. Use Run preview to reload, Stop preview to close it, or opt into Auto refresh for live source changes, and expand JavaScript console to view logs and errors. Phones switch to full preview automatically. Both room members can preview the shared project independently; interactions within the webpage are not synchronized.

The sandboxed browser preview supports plain client-side projects, local stylesheet and classic script links (including deferred scripts). It does not provide npm, a development server, backend services or a module bundler; relative JavaScript module imports and local fetch requests are not supported. External resources depend on browser cross-origin policies.

## Clear a workspace or file group

Click the small trash icon next to **Python files**, **Web files** or **Data files** to clear that category. Click the Explorer trash icon or press **Alt + Shift + X** to clear the whole workspace. Confirm the file list first; you may download a ZIP backup. Room deletions are synchronized and use an atomic revision check to protect partner edits. Original files on your device are not removed.

