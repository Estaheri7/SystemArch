import type { Artifact, SchemaField } from "@systemarch/domain";
import { InterchangeError } from "../errors.js";
import { artifactBase, follow, isObject, limited, longText, objects, own, parseSource, pointer, Report, string, title, toYaml } from "./core.js";
import type { Candidate, ExportResult, Json } from "./core.js";
import { childFields, objectSchema, SchemaReader, topFields, writeSchema } from "./schema-tree.js";

const methods = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];
const locations = ["path", "query", "header", "cookie"] as const;
const statusName = /^(?:[1-5](?:\d\d|XX)|default)$/;
type Contract = Extract<Artifact, { kind: "contract" }>;

function mediaSchema(content: unknown, path: string, report: Report) {
  const entries = objects(content);
  const chosen = entries.find(([type]) => type === "application/json") ?? entries.find(([type]) => /[/+]json\b/.test(type)) ?? entries[0];
  if (!chosen) return;
  const [type, media] = chosen;
  if (entries.length > 1) report.warn(path, "Media types", `Only ${type} is kept.`);
  else if (type !== "application/json") report.info(path, "Media type", `${type} is not stored.`);
  if (isObject(media)) report.unknown(`${path}/${pointer(type)}`, media, ["schema"]);
  return { schema: own(media, "schema"), path: `${path}/${pointer(type)}/schema` };
}

/** One line per scheme, in a form that export can read back. */
function readSecurity(root: Json, report: Report) {
  const kept = string(own(root.info, "x-systemarch-auth"));
  const lines = objects(own(root.components, "securitySchemes")).flatMap(([name, value]) => {
    const path = `#/components/securitySchemes/${pointer(name)}`, scheme = follow(root, value, path, report);
    if (!scheme) return [];
    if (scheme.type === "http" && string(scheme.scheme)) return [`${name}: http ${String(scheme.scheme)}`];
    if (scheme.type === "apiKey" && string(scheme.in) && string(scheme.name)) return [`${name}: apiKey ${String(scheme.in)} ${String(scheme.name)}`];
    report.warn(path, `Security scheme ${String(scheme.type)}`, "Its settings have no native field.", "Only the name and type are kept.");
    return [`${name}: ${String(scheme.type)}`];
  });
  return kept ?? lines.join("\n");
}

export function importOpenApi(text: string, newId: () => string): Candidate {
  const root = parseSource(text), report = new Report();
  const version = string(root.openapi) ?? "";
  if (!/^3\.[01]\.\d+/.test(version)) throw new InterchangeError(`Choose an OpenAPI 3.0 or 3.1 file.${version || root.swagger ? ` This one declares ${version || String(root.swagger)}.` : ""}`, "unsupported_version");
  report.unknown("#", root, ["openapi", "info", "paths", "components", "security"]);
  const info = isObject(root.info) ? root.info : {};
  report.unknown("#/info", info, ["title", "version", "description", "x-systemarch-auth"]);
  if (isObject(root.components)) report.unknown("#/components", root.components, ["schemas", "securitySchemes", "parameters", "requestBodies", "responses"]);
  const name = title(report, "#/info/title", info.title, "Imported API");
  const id = newId();
  report.map("#", "Interface contract", name, id);

  const found: { path: string; address: string; method: string; operation: Json; shared: unknown }[] = [];
  for (const [address, value] of objects(root.paths)) {
    const path = `#/paths/${pointer(address)}`, item = follow(root, value, path, report);
    if (!item) continue;
    report.unknown(path, item, [...methods, "parameters", "$ref"]);
    for (const method of methods) if (isObject(item[method])) found.push({ path: `${path}/${method}`, address, method, operation: item[method], shared: item.parameters });
  }
  if (!found.length) throw new InterchangeError("This file has no operations to import.");

  const operations = limited(report, "#/paths", "Operations", found, 100).map(({ path, address, method, operation, shared }) => {
    report.unknown(path, operation, ["operationId", "summary", "description", "parameters", "requestBody", "responses"]);
    for (const field of ["summary", "description"]) if (operation[field]) report.warn(`${path}/${field}`, "Operation text", "Operations have no description field.");
    const operationId = newId(), operationName = title(report, `${path}/operationId`, operation.operationId, `${method.toUpperCase()} ${address}`.slice(0, 256));
    report.map(path, "Operation", operationName, operationId);

    const request = new SchemaReader(root, report, newId);
    const parameters = new Map<string, { parameter: Json; path: string }>();
    for (const [list, listPath] of [[shared, `${path.slice(0, path.lastIndexOf("/"))}/parameters`], [operation.parameters, `${path}/parameters`]] as const) {
      if (Array.isArray(list)) for (const [index, value] of list.entries()) {
        const at = `${listPath}/${index}`, parameter = follow(root, value, at, report);
        if (parameter) parameters.set(`${String(parameter.in)}:${String(parameter.name)}`, { parameter, path: at });
      }
    }
    for (const location of locations) {
      const here = [...parameters.values()].filter(({ parameter }) => parameter.in === location);
      if (!here.length) continue;
      const parent = request.add({ name: location, type: "object", required: true, description: "" }, path);
      for (const { parameter, path: at } of here) {
        report.unknown(at, parameter, ["name", "in", "required", "description", "schema", "content"]);
        const media = parameter.schema === undefined ? mediaSchema(parameter.content, `${at}/content`, report) : undefined;
        if (parent) request.read(media?.schema ?? parameter.schema, string(parameter.name) ?? "", media?.path ?? `${at}/schema`, {
          parentId: parent.id, required: parameter.required === true, description: longText(report, at, parameter.description), depth: 1,
        });
      }
    }
    const body = operation.requestBody === undefined ? undefined : follow(root, operation.requestBody, `${path}/requestBody`, report);
    if (body) {
      const media = mediaSchema(body.content, `${path}/requestBody/content`, report);
      request.read(media?.schema, "body", media?.path ?? `${path}/requestBody`, { required: body.required === true, description: longText(report, path, body.description) });
    }

    const response = new SchemaReader(root, report, newId), errors = new SchemaReader(root, report, newId);
    for (const [status, value] of objects(operation.responses)) {
      const at = `${path}/responses/${status}`, result = follow(root, value, at, report);
      if (!result) continue;
      report.unknown(at, result, ["description", "content"]);
      const reader = /^[123]/.test(status) ? response : errors, description = longText(report, at, result.description);
      const media = mediaSchema(result.content, `${at}/content`, report);
      if (media) reader.read(media.schema, status, media.path, { required: true, description });
      else reader.add({ name: status, type: "null", required: true, description }, at);
    }
    return { id: operationId, name: operationName, method: method.toUpperCase(), path: address, request: request.fields, response: response.fields, errors: errors.fields };
  });
  return { title: name, format: `OpenAPI ${version}`, report, artifacts: [{
    ...artifactBase(id, name, longText(report, "#/info/description", info.description), `OpenAPI ${version}`), kind: "contract",
    body: { protocol: "http", version: title(report, "#/info/version", info.version, "1.0.0"), auth: readSecurity(root, report), operations },
  }] };
}

function writeSecurity(auth: string, report: Report) {
  const schemes: Json = {};
  let unsupported = false;
  for (const line of auth.split("\n").map((text) => text.trim()).filter(Boolean)) {
    const http = /^([\w.-]+): http (\S+)$/.exec(line), key = /^([\w.-]+): apiKey (query|header|cookie) (\S+)$/.exec(line);
    if (http) schemes[http[1]!] = { type: "http", scheme: http[2] };
    else if (key) schemes[key[1]!] = { type: "apiKey", in: key[2], name: key[3] };
    else unsupported = true;
  }
  if (unsupported) report.warn("Authentication", "Authentication text", "It does not describe a standard security scheme.", "Kept as x-systemarch-auth.");
  return { schemes, extension: unsupported ? { "x-systemarch-auth": auth } : {} };
}

export function exportOpenApi(artifact: Contract): ExportResult {
  const { body } = artifact, report = new Report();
  if (body.protocol !== "http") throw new InterchangeError("Only HTTP contracts can be exported as OpenAPI.", "unsupported_contract");
  if (body.timeout) report.warn("Timeout", "Contract timeout", "OpenAPI has no field for it.");
  const security = writeSecurity(body.auth, report), paths: Record<string, Json> = {};

  for (const operation of body.operations) {
    const where = operation.name, method = operation.method.trim().toLowerCase();
    if (!methods.includes(method)) { report.warn(where, "Operation", `“${operation.method}” is not an HTTP method.`); continue; }
    const address = operation.path.trim().startsWith("/") ? operation.path.trim() : `/${operation.path.trim()}`;
    if (own(paths[address], method) !== undefined) { report.warn(where, "Operation", `Another operation already uses ${method.toUpperCase()} ${address}.`); continue; }

    const top = topFields(operation.request), parameters: Json[] = [];
    const isLocation = (field: SchemaField) => field.type === "object" && locations.some((location) => location === field.name);
    for (const field of top.filter(isLocation)) for (const child of childFields(operation.request, field)) {
      if (child.type === "object" || child.type === "array") report.info(where, `Parameter ${child.name}`, "Its serialization style is not stored.");
      const { description, ...schema } = writeSchema(child, operation.request, report, `${where}/${child.name}`);
      parameters.push({ name: child.name, in: field.name, required: field.name === "path" || child.required, ...(description ? { description } : {}), schema });
    }
    for (const [, name] of address.matchAll(/\{([^{}]+)\}/g)) if (!parameters.some((parameter) => parameter.in === "path" && parameter.name === name)) {
      parameters.push({ name, in: "path", required: true, schema: { type: "string" } });
      report.info(where, `Path parameter ${name}`, "The contract does not describe it.", "Written as a string.");
    }
    const other = top.filter((field) => !isLocation(field));
    let requestBody: Json | undefined;
    if (other.length) {
      const whole = other.length === 1 && other[0]!.name === "body" ? other[0] : undefined;
      if (!whole) report.info(where, "Request fields", "They have no declared location.", "Written as one JSON body.");
      const schema = whole ? writeSchema(whole, operation.request, report, `${where}/body`) : objectSchema(other, operation.request, report, `${where}/body`);
      requestBody = { required: whole?.required ?? true, content: { "application/json": { schema } } };
    }

    const responses: Record<string, Json> = {};
    const write = (fields: SchemaField[], fallback: string, text: string) => {
      const statuses = topFields(fields).filter(({ name }) => statusName.test(name)), rest = topFields(fields).filter(({ name }) => !statusName.test(name));
      for (const field of statuses) {
        if (responses[field.name]) { report.warn(where, `Status ${field.name}`, "It is listed twice."); continue; }
        const { description, ...schema } = writeSchema(field, fields, report, `${where}/${field.name}`);
        responses[field.name] = { description: description ?? text, ...(field.type !== "null" && { content: { "application/json": { schema } } }) };
      }
      if (!rest.length) return;
      if (responses[fallback]) { report.warn(where, "Response fields", `Status ${fallback} is already described.`); return; }
      report.info(where, "Response fields", "They have no declared status.", `Written as status ${fallback}.`);
      responses[fallback] = { description: text, content: { "application/json": { schema: objectSchema(rest, fields, report, `${where}/${fallback}`) } } };
    };
    write(operation.response, "200", "Success");
    write(operation.errors, "default", "Error");
    if (!Object.keys(responses).length) {
      responses.default = { description: "Not described" };
      report.info(where, "Response", "The contract does not describe one.", "Written as an empty default response.");
    }
    paths[address] = { ...paths[address], [method]: { operationId: operation.name, ...(parameters.length && { parameters }), ...(requestBody && { requestBody }), responses } };
  }
  report.info("Contract", "SystemArch details", "Status, tags, owner, traces and IDs are not part of OpenAPI.", "Not included.");
  const names = Object.keys(security.schemes);
  return { diagnostics: report.diagnostics, content: toYaml({
    openapi: "3.1.0",
    info: { title: artifact.title, version: body.version, ...(artifact.description && { description: artifact.description }), ...security.extension },
    paths, ...(names.length && { components: { securitySchemes: security.schemes }, security: names.map((name) => ({ [name]: [] })) }),
  }) };
}
