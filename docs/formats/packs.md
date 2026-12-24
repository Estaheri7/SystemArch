# Packs and blueprints

A `.systemarch-pack` file is a ZIP archive with data only. It cannot contain scripts, HTML or SVG.

```text
manifest.json    identity, license, author, provenance, dependencies, checksums
payload.json     the content for its kind
assets/<sha256>  images used by a visual or blueprint
```

| Kind | Content |
| --- | --- |
| `definition` | Custom component definitions, each with its hash |
| `visual` | A built-in building shape, four colors and an optional raster icon (256 KiB) |
| `blueprint` | A model fragment, its exact definitions, outside references and parameters |

An ID and version never change once installed. Installing identical content again does nothing; different content under the same ID and version never replaces it. Missing or different dependencies are refused by name. The list includes custom visuals that the definitions use, so import those packs first.

If an ID is taken by different content, the preview offers a separate copy. The pack gets a new ID, and so does each colliding definition or visual and every definition that contains one. The preview lists each old and new ID. The same file always gets the same new IDs.

A definition points to a visual by ID and version. A project file can arrive without that visual. Its components then use their category style.

## Blueprints

A blueprint lists every reference that leaves the selection. When it is used, each one is either bound to an existing item of the same kind or left out. Leaving one out also removes whatever depends on it, and the removals are listed. Parameters replace declared component values.

Using a blueprint creates new IDs for all of its items. The copy has no later link to the blueprint.
