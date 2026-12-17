-- the keeper's fingerprint, from the first put that named one (app/keys/def-ground/box.mjs): from then on nothing of the box is removed without the keeper
CREATE TABLE IF NOT EXISTS box_keeper (box TEXT PRIMARY KEY, pin TEXT NOT NULL);
