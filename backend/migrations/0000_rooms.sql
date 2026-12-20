CREATE TABLE rooms (id TEXT PRIMARY KEY, created INTEGER NOT NULL, updated INTEGER NOT NULL);
--> statement-breakpoint
CREATE TABLE files (room TEXT NOT NULL, path TEXT NOT NULL, content TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1, PRIMARY KEY(room,path));
--> statement-breakpoint
CREATE TABLE members (room TEXT NOT NULL, client TEXT NOT NULL, name TEXT NOT NULL, active_file TEXT NOT NULL, seen INTEGER NOT NULL, PRIMARY KEY(room,client));
