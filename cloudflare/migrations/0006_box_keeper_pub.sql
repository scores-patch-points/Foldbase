-- the keeper column held a bare fingerprint (box.mjs's old, unauthenticated scheme); it is now a signed claim's public key (app/keys/def-ground/box.mjs claimFor/claimSent): nothing checked
-- it against anything, so anyone holding a space's pass could name themselves the keeper first. There is no real data to carry over (unlaunched beta): drop and remake with the new column.
DROP TABLE IF EXISTS box_keeper;
CREATE TABLE box_keeper (box TEXT PRIMARY KEY, pub TEXT NOT NULL);
