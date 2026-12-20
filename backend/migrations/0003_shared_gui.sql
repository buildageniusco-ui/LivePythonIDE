ALTER TABLE room_terminals ADD COLUMN gui TEXT NOT NULL DEFAULT 'null';
ALTER TABLE room_terminals ADD COLUMN gui_event TEXT;
ALTER TABLE room_terminals ADD COLUMN gui_last_event TEXT;
