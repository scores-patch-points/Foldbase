# The first sealed-drive format

One real backup (25 Dec 2026) was made with it. This is the only code that opens that backup: keep it as long as the backup is kept. New backups use `tools/seal-drive.mjs`.

- Holds `seal.json`, `part-*.bin`, `part-*.idx`, `done`. Repeats are not removed.
- `node tools/sealed-v1/tools/seal-drive.mjs verify <folder> <backup>`
- `node tools/sealed-v1/tools/seal-drive.mjs restore <backup> <empty folder>`
