# Full backups

A `.backup.systemarch` file holds everything SystemArch stores for one project. Download it in **Files** in the workspace, and restore it from the project list.

| Included | Not included |
| --- | --- |
| Every branch, with changes that are not saved as a revision | Undo history |
| Every revision, its links and its content | Other projects |
| Scenarios, simulation runs, results, checks and events | Catalog items and packs that the project does not use |
| Images, pinned definitions and the visual packs in use | |
| Project list settings | |

The file is not encrypted. Anyone who has it can read the whole project history.

## Layout

A deterministic ZIP with the manifest described in [project files](project-files.md). `exportKind` is `full-backup`.

```text
manifest.json                     path, SHA-256 and size of every other file
project.json, branches.json, revisions.json, runs.json, preferences.json
blobs/<sha256>                    model and layout states, each stored once
assets/<sha256>
traces/<run id>.json.gz
packs/<sha256>.systemarch-pack
```

Limits: 512 MiB, 256 MiB per entry, 20,000 entries. A project with a longer history cannot be written as one file, and the download gives an error. In that case, stop SystemArch and copy the data folder.

## Creating

All data is read in one database transaction. The finished file is read back and checked before the download starts, so a project that cannot be restored gives an error instead of a file.

A simulation that is still running is stored as interrupted.

## Restoring

The whole file is checked first: checksums, every saved state, revision links, runs, events, images and packs. Then everything is written in one transaction. A problem at any point leaves the database unchanged.

Restoring always creates a project and never replaces one.

- **Restore project** keeps the original IDs. It is available when the project does not exist on this computer.
- **Restore as a separate copy** gives the project, branches, revisions and runs new IDs. Items inside the model keep theirs.

To go back to a backup of an existing project, restore a copy, check it, and archive the old project.

The project list settings in the file are used only when you choose that option.

## Database upgrades

SystemArch copies the database to `backups/` in the data folder before it upgrades the schema. An upgrade is one transaction. If it fails, the database keeps its old version and SystemArch does not start.

A database or file from a newer version is refused and left unchanged. SystemArch never resets or repairs a damaged database on its own.

To recover, stop SystemArch and keep a copy of the whole data folder. Then replace `systemarch.sqlite` with a file from `backups/`, and remove `systemarch.sqlite-wal` and `systemarch.sqlite-shm`. Use the SystemArch version that made that database, or a newer one.
