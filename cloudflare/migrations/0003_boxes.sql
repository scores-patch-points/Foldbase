CREATE TABLE IF NOT EXISTS boxed (box TEXT NOT NULL, name TEXT NOT NULL, value BLOB, PRIMARY KEY (box, name));
CREATE INDEX IF NOT EXISTS boxed_name ON boxed (name);
