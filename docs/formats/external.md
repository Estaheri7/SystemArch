# External formats

These formats hold less than a SystemArch project. Every import and export comes with a report of what was not kept. To keep everything, use a [project file](project-files.md).

Imports are previewed first and applied as one edit, so Undo removes everything they added. A preview is only valid for the branch state it was made from. References to other files or websites are never opened. Files can be up to 2 MiB; YAML custom tags, duplicate keys and heavy alias use are rejected.

Small reference files are in [examples](examples).

## OpenAPI

Reads 3.0 and 3.1. Writes 3.1.0 as YAML. One file is one interface contract.

| OpenAPI | SystemArch |
| --- | --- |
| `info` title, version, description | Contract title, version, description |
| Path and method | Operation (up to 100) |
| `operationId` | Operation name, or the method and path if missing |
| Parameters | Request fields inside `path`, `query`, `header` and `cookie` |
| Request body | Request field `body` |
| 1xx, 2xx and 3xx responses | Response field named after the status |
| 4xx, 5xx and `default` responses | Error field named after the status |
| `http` and `apiKey` security schemes | One line each in the authentication text |

One media type is kept, preferably `application/json`. Schemas keep type, properties, required, items and description. `allOf` is combined into one object. Local references are expanded; recursive and external ones stay references. Everything else is reported, including formats, enums, nullable values, examples, servers, callbacks, webhooks and security per operation.

Request fields outside the names above are exported as one JSON body.

## AsyncAPI

Reads and writes 3.0. One file is one event contract.

Channels, messages, payloads, headers and the correlation location are kept. The file describes one application. If a component owns the contract, `send` makes it a publisher and `receive` a subscriber; export writes operations only for the owner. Protocol, delivery, ordering, retention, deduplication, correlation and dead-letter text are written as `x-systemarch-*` fields, because AsyncAPI has no matching standard field. Bindings, traits, replies and security are reported.

## DBML

Reads and writes tables, columns, primary keys, unique and plain indexes, column defaults, checks, notes on columns, and references with their update and delete actions. Each table becomes an entity with a relational mapping. A reference always becomes a relationship. It also becomes a foreign key if the target columns are unique and the types match.

Increments, enums, partial tables, table groups, and expression indexes are reported.

## SQL drafts

Export only, for PostgreSQL, SQLite and generic SQL. SystemArch never runs SQL or connects to a database. The draft holds `CREATE TABLE`, primary keys, unique constraints, defaults, checks, foreign keys with their actions, and plain indexes. Rules that are not written as an SQL condition stay in the model and are reported. Names are always quoted. Known types are translated; any other type becomes text and is reported. Mappings that are not relational are left out.

## CALM

Reads and writes the FINOS Common Architecture Language Model, release 1.4 (`https://calm.finos.org/release/1.4/meta/calm.json`). The supported parts are checked locally. A file that names another CALM release is refused.

| CALM | SystemArch |
| --- | --- |
| Node | Component; you can choose its type, match an existing one or leave it out |
| Node description | Component description, or documentation owned by the component if it is longer than 4,096 characters |
| Interface | Port |
| `connects`, `interacts` | Relationship of kind calls |
| `deployed-in` | Relationship of kind deploys on |
| `composed-of` | Group. On export: a component and the components inside it |

A source ID that is a UUID and not yet used in the branch stays the same. SystemArch writes the exact relationship kind as metadata and reads it back. Controls, flows, decision records, options, node details and other metadata are reported.
