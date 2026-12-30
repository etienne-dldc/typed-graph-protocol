import type {
  ApiArgument,
  ApiEndpoint,
  ApiEndpointType,
  ApiFunctionType,
  ApiNamespace,
  ApiNode,
  ApiObjectProperty,
  ApiObjectType,
  ApiTree,
  ApiType,
  ApiTypeDeclaration,
} from "./discovery.ts";

const INDENT = "  ";

const IDENTIFIER_RE = /^[$_\p{ID_Start}][$\u200C\u200D\p{ID_Continue}]*$/u;

// Keywords that cannot be used as TypeScript binding identifiers in modules.
const RESERVED_WORDS = new Set([
  "arguments",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "eval",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "implements",
  "import",
  "in",
  "instanceof",
  "interface",
  "let",
  "new",
  "null",
  "package",
  "private",
  "protected",
  "public",
  "return",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
]);

// Type operator keywords that are valid binding names but not bare type references.
const RESERVED_TYPE_REFERENCE_WORDS = new Set(["infer", "keyof", "readonly", "unique"]);

function indent(level: number): string {
  return INDENT.repeat(level);
}

function isIdentifierWord(name: string): boolean {
  return IDENTIFIER_RE.test(name) && !RESERVED_WORDS.has(name);
}

function assertIdentifier(name: string, role: string): void {
  if (!isIdentifierWord(name)) {
    throw new Error(
      `Invalid ${role} name ${JSON.stringify(name)}: expected a valid TypeScript identifier`,
    );
  }
}

function formatPropertyKey(name: string): string {
  return /^[$_\p{ID_Start}][$\u200C\u200D\p{ID_Continue}]*$/u.test(name)
    ? name
    : JSON.stringify(name);
}

function assertTypeReferenceName(name: string, role: string): void {
  const parts = name.split(".");
  if (
    parts.some(
      (part) =>
        !IDENTIFIER_RE.test(part) ||
        RESERVED_WORDS.has(part) ||
        RESERVED_TYPE_REFERENCE_WORDS.has(part),
    )
  ) {
    throw new Error(
      `Invalid ${role} name ${JSON.stringify(name)}: expected a valid TypeScript type name`,
    );
  }
}

function sanitizeCommentLines(comment: string): string[] {
  return comment.replace(/\r\n?/g, "\n").replace(/\*\//g, "*\\/").split("\n");
}

function renderJsDoc(comment: string, indentation: string): string[] {
  const lines = sanitizeCommentLines(comment);
  if (lines.length === 1) {
    return [lines[0] === "" ? `${indentation}/** */` : `${indentation}/** ${lines[0]} */`];
  }
  return [
    `${indentation}/**`,
    ...lines.map((line) => (line === "" ? `${indentation} *` : `${indentation} * ${line}`)),
    `${indentation} */`,
  ];
}

function renderEndpointJsDoc(
  comment: string | undefined,
  endpointType: ApiEndpointType,
  indentation: string,
): string[] {
  const tag = `@endpoint ${endpointType}`;
  if (comment === undefined) {
    return [`${indentation}/** ${tag} */`];
  }
  const lines = sanitizeCommentLines(comment);
  if (lines.length === 1 && lines[0] === "") {
    return [`${indentation}/** ${tag} */`];
  }
  return [
    `${indentation}/**`,
    ...lines.map((line) => (line === "" ? `${indentation} *` : `${indentation} * ${line}`)),
    `${indentation} * ${tag}`,
    `${indentation} */`,
  ];
}

function renderLiteral(value: string | number | boolean | null): string {
  if (value === null) {
    return "null";
  }
  if (typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  if (typeof value === "number" && Number.isFinite(value) && !Object.is(value, -0)) {
    return String(value);
  }
  throw new Error(`Invalid literal value ${String(value)}: expected a JSON-safe literal`);
}

function renderFunctionType(type: ApiFunctionType, level: number): string {
  return `${renderArgumentList(type.arguments, level)} => ${renderType(type.returns, level)}`;
}

function renderArgumentList(args: ApiArgument[], level: number): string {
  for (const arg of args) {
    assertIdentifier(arg.name, "parameter");
  }
  const hasComments = args.some((arg) => arg.comment !== undefined);
  if (!hasComments) {
    const rendered = args.map(
      (arg) => `${arg.name}${arg.optional ? "?" : ""}: ${renderType(arg.type, level)}`,
    );
    return `(${rendered.join(", ")})`;
  }
  if (args.length === 0) {
    return "()";
  }
  const innerIndent = indent(level + 1);
  const lines: string[] = ["("];
  args.forEach((arg, index) => {
    if (arg.comment !== undefined) {
      lines.push(...renderJsDoc(arg.comment, innerIndent));
    }
    const comma = index < args.length - 1 ? "," : "";
    lines.push(
      `${innerIndent}${arg.name}${arg.optional ? "?" : ""}: ${renderType(arg.type, level + 1)}${comma}`,
    );
  });
  lines.push(`${indent(level)})`);
  return lines.join("\n");
}

function renderObjectType(type: ApiObjectType, level: number): string {
  if (type.properties.length === 0) {
    return "{}";
  }
  const lines: string[] = ["{"];
  for (const property of type.properties) {
    lines.push(...renderObjectProperty(property, level + 1));
  }
  lines.push(`${indent(level)}}`);
  return lines.join("\n");
}

function renderObjectProperty(property: ApiObjectProperty, level: number): string[] {
  const lines: string[] = [];
  const indentation = indent(level);
  if (property.comment !== undefined) {
    lines.push(...renderJsDoc(property.comment, indentation));
  }
  lines.push(
    `${indentation}${formatPropertyKey(property.name)}${property.optional ? "?" : ""}: ${renderType(property.type, level)};`,
  );
  return lines;
}

function renderType(type: ApiType, level: number): string {
  switch (type.kind) {
    case "primitive":
      return type.type;
    case "literal":
      return renderLiteral(type.value);
    case "array": {
      const item = renderType(type.items, level);
      if (
        type.items.kind === "union" ||
        type.items.kind === "nullable" ||
        type.items.kind === "function"
      ) {
        return `(${item})[]`;
      }
      return `${item}[]`;
    }
    case "nullable": {
      const inner = renderType(type.type, level);
      return type.type.kind === "function" ? `(${inner}) | null` : `${inner} | null`;
    }
    case "union": {
      if (type.types.length === 0) {
        return "never";
      }
      const members = type.types.map((member) => {
        const rendered = renderType(member, level);
        return member.kind === "function" ? `(${rendered})` : rendered;
      });
      return members.join(" | ");
    }
    case "object":
      return renderObjectType(type, level);
    case "ref":
    case "builtin": {
      const role = type.kind === "ref" ? "type reference" : "builtin type";
      assertTypeReferenceName(type.name, role);
      const params = type.params ?? [];
      if (params.length === 0) {
        return type.name;
      }
      const renderedParams = params.map((param) => renderType(param, level));
      return `${type.name}<${renderedParams.join(", ")}>`;
    }
    case "function":
      return renderFunctionType(type, level);
  }
}

function renderEndpointProperty(endpoint: ApiEndpoint, level: number): string[] {
  const indentation = indent(level);
  const lines = renderEndpointJsDoc(endpoint.comment, endpoint.type, indentation);
  const args = renderArgumentList(endpoint.arguments, level);
  const returns = renderType(endpoint.returns, level);
  let resultType: string;
  switch (endpoint.type) {
    case "query":
    case "mutation":
      resultType = `Promise<${returns}>`;
      break;
    case "stream":
      resultType = `AsyncIterable<${returns}>`;
      break;
    default:
      throw new Error(`Unsupported endpoint type ${JSON.stringify(endpoint.type)}`);
  }
  lines.push(`${indentation}${formatPropertyKey(endpoint.name)}: ${args} => ${resultType};`);
  return lines;
}

function renderNamespaceObject(namespace: ApiNamespace, level: number): string {
  if (namespace.children.length === 0) {
    return "{}";
  }
  const lines: string[] = ["{"];
  for (const child of namespace.children) {
    lines.push(...renderNodeProperty(child, level + 1));
  }
  lines.push(`${indent(level)}}`);
  return lines.join("\n");
}

function renderNodeProperty(node: ApiNode, level: number): string[] {
  if (node.kind === "endpoint") {
    return renderEndpointProperty(node, level);
  }
  const indentation = indent(level);
  const lines: string[] = [];
  if (node.comment !== undefined) {
    lines.push(...renderJsDoc(node.comment, indentation));
  }
  lines.push(
    `${indentation}${formatPropertyKey(node.name)}: ${renderNamespaceObject(node, level)};`,
  );
  return lines;
}

function renderEntry(namespace: ApiNamespace): string[] {
  assertIdentifier(namespace.name, "entry namespace");
  const lines: string[] = [];
  if (namespace.comment !== undefined) {
    lines.push(...renderJsDoc(namespace.comment, ""));
  }
  if (namespace.children.length === 0) {
    lines.push(`export interface ${namespace.name} {}`);
    return lines;
  }
  lines.push(`export interface ${namespace.name} {`);
  for (const child of namespace.children) {
    lines.push(...renderNodeProperty(child, 1));
  }
  lines.push("}");
  return lines;
}

function renderTypeDeclaration(declaration: ApiTypeDeclaration): string[] {
  assertIdentifier(declaration.name, "type declaration");
  const parameters = declaration.parameters ?? [];
  for (const parameter of parameters) {
    assertIdentifier(parameter, "type parameter");
  }
  const typeParameters = parameters.length > 0 ? `<${parameters.join(", ")}>` : "";
  const lines: string[] = [];
  if (declaration.comment !== undefined) {
    lines.push(...renderJsDoc(declaration.comment, ""));
  }
  if (declaration.kind === "interface") {
    const properties = declaration.properties ?? [];
    if (properties.length === 0) {
      lines.push(`export interface ${declaration.name}${typeParameters} {}`);
      return lines;
    }
    lines.push(`export interface ${declaration.name}${typeParameters} {`);
    for (const property of properties) {
      lines.push(...renderObjectProperty(property, 1));
    }
    lines.push("}");
    return lines;
  }
  if (declaration.kind === "alias") {
    if (declaration.type === undefined) {
      throw new Error(
        `Invalid type declaration ${JSON.stringify(declaration.name)}: alias requires a type`,
      );
    }
    lines.push(
      `export type ${declaration.name}${typeParameters} = ${renderType(declaration.type, 0)};`,
    );
    return lines;
  }
  throw new Error(`Unsupported type declaration kind ${JSON.stringify(declaration.kind)}`);
}

export function serializeApiTree(api: ApiTree): string {
  const entryNames = new Set(api.entries.map((entry) => entry.name));
  const sections: string[] = [];

  for (const entry of api.entries) {
    sections.push(renderEntry(entry).join("\n"));
  }
  for (const declaration of api.types) {
    if (entryNames.has(declaration.name)) {
      continue;
    }
    sections.push(renderTypeDeclaration(declaration).join("\n"));
  }

  if (sections.length === 0) {
    return "";
  }
  return `${sections.join("\n\n")}\n`;
}
