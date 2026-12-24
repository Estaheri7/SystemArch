# Project files

SystemArch writes one branch state in two layouts. Both hold the model, layouts, pinned definitions and used images. Neither holds revision history, other branches or simulation results. A [full backup](backups.md) does.

| Layout | Use | `format` in the manifest |
| --- | --- | --- |
| `.systemarch` file | Move or keep a project as one file | `systemarch-project` |
| Folder (downloaded as `.zip`) | Keep a project in a Git repository | `systemarch-directory` |

## Single file

A ZIP archive with UTF-8 JSON in canonical key order. Entries are sorted and carry a fixed date, so the same state always gives the same bytes.

```text
manifest.json
project.json                      id, name, description
semantic.json                     canonical model without definitions
presentation.json                 views and layouts
definitions/<namespace>__<name>/<version>.json
assets/<sha256>                   PNG, JPEG or WebP
```

## Folder

The same data as indented JSON with LF line endings, one file per item. File names are stable IDs, so a rename changes one file and a layout edit never touches the model.

```text
manifest.json
index.json                        root scope and collection names
project.json
semantic/<collection>/<id>.json
presentation/<collection>/<id>.json
definitions/…, assets/…
.gitattributes                    turns line-ending conversion off
```

SystemArch never runs Git. Unpack the folder where you want it and commit it yourself. The import reads a chosen folder and ignores its `.git` folder.

## Manifest

| Field | Meaning |
| --- | --- |
| `formatVersion` | Currently `1`. Other versions are refused without changing the file. |
| `schemaVersion` | Model version, currently `1`. |
| `exportKind` | `working` for one branch state, `full-backup` for a [full backup](backups.md). |
| `createdByVersion` | The SystemArch version that wrote the file. |
| `entries` | Path, SHA-256 and size of every other file. |
| `requiredFeatures` | Features a reader must support. Any unknown entry stops the import. |

## Import

The whole file is checked before anything is written: paths, sizes, checksums, schema and references. Hand-edited files fail their checksum. Unlisted files, links, encrypted entries and ZIP64 archives are refused.

Limits: 100 MiB file, 250 MiB unpacked, 100 MiB per entry, 5,000 entries. A very large project can exceed the entry limit in the folder layout; use the single file for it.

An import can keep the original IDs, create a separate copy with new IDs, or replace a branch. Replacing first saves a recovery revision.
