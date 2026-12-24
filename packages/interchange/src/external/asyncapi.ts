import type { Artifact, ArtifactInput } from "@systemarch/domain";
import { InterchangeError } from "../errors.js";
import { artifactBase, follow, isObject, limited, longText, objects, parseSource, pointer, Report, string, title, toYaml, uniqueName } from "./core.js";
import type { Candidate, ExportResult, ImportOptions, Json } from "./core.js";
import { objectSchema, refOf, SchemaReader, topFields, writeSchema } from "./schema-tree.js";

type EventContract = Extract<Artifact, { kind: "event-contract" }>;
type Channel = Extract<ArtifactInput, { kind: "event-contract" }>["body"]["channels"][number];
const details = ["ordering", "retention", "deduplication", "deadLetter"] as const;
const deliveries = ["at-most-once", "at-least-once", "exactly-once"] as const;

export function importAsyncApi(text: string, newId: () => string, owner: ImportOptions["owner"]): Candidate {
  const root = parseSource(text), report = new Report(), version = string(root.asyncapi) ?? "";
  if (!/^3\.0\.\d+/.test(version)) throw new InterchangeError(`Choose an AsyncAPI 3.0 file.${version ? ` This one declares ${version}.` : ""}`, "unsupported_version");
  report.unknown("#", root, ["asyncapi", "info", "channels", "operations", "components", "servers"]);
  const info = isObject(root.info) ? root.info : {};
  report.unknown("#/info", info, ["title", "version", "description"]);
  if (isObject(root.components)) report.unknown("#/components", root.components, ["schemas", "messages", "channels", "operations", "servers"]);
  const name = title(report, "#/info/title", info.title, "Imported events"), id = newId();
  report.map("#", "Event contract", name, id);

  const servers = new Map<string, string>(objects(root.servers).flatMap(([key, value]) => {
    const path = `#/servers/${pointer(key)}`, server = follow(root, value, path, report);
    if (server) report.unknown(path, server, ["protocol"]);
    return server && string(server.protocol) ? [[`#/servers/${pointer(key)}`, String(server.protocol)] as const] : [];
  }));

  const messages: Extract<ArtifactInput, { kind: "event-contract" }>["body"]["messages"] = [];
  // The same definition can be reached from several channels, so messages are kept by identity.
  const messageIds = new Map<Json, string>(), correlations = new Map<string, string>();
  function readMessage(value: unknown, key: string, path: string) {
    const message = follow(root, value, path, report);
    if (!message) return;
    const existing = messageIds.get(message);
    if (existing) return existing;
    if (messages.length >= 100) { report.warn(path, "Messages", "Only 100 fit in one contract."); return; }
    report.unknown(path, message, ["name", "title", "summary", "description", "payload", "headers", "correlationId", "contentType"]);
    if (string(message.contentType) && message.contentType !== "application/json") report.warn(path, "Content type", `${String(message.contentType)} is not stored.`);
    const messageId = newId(), messageName = title(report, path, message.name ?? message.title, title(report, path, key, "Message"));
    messageIds.set(message, messageId);
    report.map(path, "Message", messageName, messageId);
    const read = (part: "payload" | "headers") => {
      const reader = new SchemaReader(root, report, newId), source = message[part];
      if (source === undefined) return [];
      const multi = isObject(source) && Object.hasOwn(source, "schemaFormat") ? source : undefined;
      if (multi && !/^application\/(?:schema\+(?:json|yaml)|vnd\.aai\.asyncapi)/.test(String(multi.schemaFormat))) {
        report.warn(`${path}/${part}`, "Schema format", `${String(multi.schemaFormat)} is not supported.`);
        return [];
      }
      const field = reader.read(multi ? multi.schema : source, part, `${path}/${part}`, { required: true });
      if (field?.type !== "object") return reader.fields;
      // The wrapper object is implied, so its fields become the top level.
      return reader.fields.filter((item) => item !== field).map((item) => {
        if (item.parentId !== field.id) return item;
        const { parentId: _wrapper, ...rest } = item;
        return rest;
      });
    };
    const correlation = message.correlationId === undefined ? undefined : follow(root, message.correlationId, `${path}/correlationId`, report);
    if (correlation && string(correlation.location)) correlations.set(messageId, String(correlation.location));
    messages.push({ id: messageId, name: messageName, description: longText(report, path, message.description ?? message.summary), payload: read("payload"), headers: read("headers") });
    return messageId;
  }

  const channels: Channel[] = [], byObject = new Map<Json, Channel>();
  for (const [key, value] of limited(report, "#/channels", "Channels", objects(root.channels), 100)) {
    const path = `#/channels/${pointer(key)}`, channel = follow(root, value, path, report);
    if (!channel || byObject.has(channel)) continue;
    report.unknown(path, channel, ["address", "messages", "servers", "title", "description", "summary", "x-systemarch-protocol", "x-systemarch-delivery", "x-systemarch-correlation", ...details.map((field) => `x-systemarch-${field}`)]);
    for (const field of ["title", "summary", "description"]) if (channel[field]) report.warn(`${path}/${field}`, "Channel text", "Channels have no description field.");
    const messageList = [...new Set(objects(channel.messages).flatMap(([messageKey, message]) => readMessage(message, messageKey, `${path}/messages/${pointer(messageKey)}`) ?? []))];
    const listed = Array.isArray(channel.servers) ? channel.servers.map((server) => servers.get(refOf(server) ?? "")) : [...servers.values()];
    const protocols = [...new Set(listed.filter((protocol) => protocol !== undefined))];
    if (protocols.length > 1) report.warn(path, "Several protocols", `Only ${protocols[0]} is kept.`);
    const extra = (field: string) => longText(report, path, channel[`x-systemarch-${field}`]);
    const channelId = newId(), channelName = title(report, path, channel.address, title(report, path, key, "Channel"));
    const located = [...new Set(messageList.flatMap((messageId) => correlations.get(messageId) ?? []))];
    const entry: Channel = {
      id: channelId, name: channelName, protocol: extra("protocol") || protocols[0] || "", messageIds: messageList, publishers: [], subscribers: [],
      ordering: extra("ordering"), retention: extra("retention"), deduplication: extra("deduplication"), deadLetter: extra("deadLetter"),
      correlation: extra("correlation") || located.join("\n"),
    };
    const delivery = deliveries.find((mode) => mode === channel["x-systemarch-delivery"]);
    if (delivery) entry.delivery = delivery;
    channels.push(entry);
    byObject.set(channel, entry);
    report.map(path, "Channel", channelName, channelId);
  }
  if (!channels.length) throw new InterchangeError("This file has no channels to import.");

  for (const [key, value] of objects(root.operations)) {
    const path = `#/operations/${pointer(key)}`, operation = follow(root, value, path, report);
    if (!operation) continue;
    report.unknown(path, operation, ["action", "channel", "messages"]);
    const channel = follow(root, operation.channel, `${path}/channel`, report), entry = channel && byObject.get(channel);
    if (!entry || operation.action !== "send" && operation.action !== "receive") { report.warn(path, "Operation", "It has no supported action or channel."); continue; }
    if (owner.kind !== "component") { report.warn(path, "Participant", `The file says this application ${operation.action === "send" ? "sends" : "receives"} here.`, "Choose a component as owner to record it."); continue; }
    const list = operation.action === "send" ? entry.publishers : entry.subscribers;
    if (!list.some((participant) => participant.id === owner.id)) list.push({ kind: "component", id: owner.id });
    if (Array.isArray(operation.messages) && operation.messages.length < entry.messageIds.length) report.warn(path, "Operation messages", "Participants apply to the whole channel.");
    report.info(path, "Operation name", `“${key}” is not stored.`, `The owner is recorded as ${operation.action === "send" ? "publisher" : "subscriber"} of ${entry.name}.`);
  }
  return { title: name, format: `AsyncAPI ${version}`, report, artifacts: [{
    ...artifactBase(id, name, longText(report, "#/info/description", info.description), `AsyncAPI ${version}`), kind: "event-contract",
    body: { version: title(report, "#/info/version", info.version, "1.0.0"), messages, channels },
  }] };
}

const keyOf = (used: Set<string>, name: string) => uniqueName(used, name.replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 200) || "item", "_");

export function exportAsyncApi(artifact: EventContract): ExportResult {
  const report = new Report(), { body } = artifact;
  const usedMessages = new Set<string>(), usedChannels = new Set<string>(), usedOperations = new Set<string>();
  const messageKeys = new Map(body.messages.map((message) => [message.id, keyOf(usedMessages, message.name)]));
  const used = new Set(body.channels.flatMap(({ messageIds }) => messageIds));
  for (const message of body.messages) if (!used.has(message.id)) report.info(message.name, "Message", "No channel uses it.", "Written under components only.");
  const messages = Object.fromEntries(body.messages.map((message) => {
    // One non-object field with the reserved name is the whole payload.
    const write = (part: "payload" | "headers") => {
      const fields = message[part], top = topFields(fields), whole = top.length === 1 && top[0]!.name === part && top[0]!.type !== "object" ? top[0] : undefined;
      return whole ? writeSchema(whole, fields, report, `${message.name}/${part}`) : objectSchema(top, fields, report, `${message.name}/${part}`);
    };
    return [messageKeys.get(message.id)!, {
      name: message.name, ...(message.description && { description: message.description }),
      ...(message.payload.length && { payload: write("payload") }), ...(message.headers.length && { headers: write("headers") }),
    }];
  }));

  const channels: Json = {}, operations: Json = {};
  const owner = artifact.ownerRef;
  for (const channel of body.channels) {
    const key = keyOf(usedChannels, channel.name);
    const extras = Object.fromEntries([["protocol", channel.protocol], ["delivery", channel.delivery], ["correlation", channel.correlation], ...details.map((field) => [field, channel[field]])]
      .filter(([, value]) => value).map(([field, value]) => [`x-systemarch-${field}`, value]));
    if (Object.keys(extras).length) report.info(channel.name, "Channel guarantees", "AsyncAPI has no standard field for protocol, delivery, ordering or similar text without a server.", "Kept as x-systemarch extensions.");
    channels[key] = {
      address: channel.name, messages: Object.fromEntries(channel.messageIds.map((id) => [messageKeys.get(id)!, { $ref: `#/components/messages/${messageKeys.get(id)!}` }])), ...extras,
    };
    for (const [action, participants] of [["send", channel.publishers], ["receive", channel.subscribers]] as const) {
      const mine = participants.filter((participant) => owner && participant.kind === owner.kind && participant.id === owner.id);
      if (mine.length) operations[keyOf(usedOperations, `${action}_${key}`)] = { action, channel: { $ref: `#/channels/${key}` } };
      if (participants.length > mine.length) report.warn(channel.name, action === "send" ? "Other publishers" : "Other subscribers", "An AsyncAPI file describes one application: the owner of this contract.");
    }
  }
  report.info("Contract", "SystemArch details", "Status, tags, traces and IDs are not part of AsyncAPI.", "Not included.");
  return { diagnostics: report.diagnostics, content: toYaml({
    asyncapi: "3.0.0", info: { title: artifact.title, version: body.version, ...(artifact.description && { description: artifact.description }) },
    channels, ...(Object.keys(operations).length && { operations }), components: { messages },
  }) };
}
