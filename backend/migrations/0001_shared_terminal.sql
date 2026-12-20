CREATE TABLE room_terminals (
  room TEXT PRIMARY KEY,
  run_id TEXT NOT NULL,
  owner TEXT NOT NULL,
  owner_name TEXT NOT NULL,
  path TEXT NOT NULL,
  phase TEXT NOT NULL,
  status TEXT NOT NULL,
  output TEXT NOT NULL DEFAULT '[]',
  prompt INTEGER NOT NULL DEFAULT 0,
  answer TEXT,
  stop_requested INTEGER NOT NULL DEFAULT 0,
  clear_requested INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1,
  lease_until INTEGER NOT NULL
);
