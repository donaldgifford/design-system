import type { Operation } from "../proxy";

/** The parts of an OpenAPI document that name its operations. */
export interface OpenApiDocument {
  servers?: readonly { url: string }[];
  paths?: Record<string, object>;
}

export interface WriteLists {
  /** What the app passes to mountProxy as writes. */
  allowed: readonly Operation[];
  /** The API's other writes, listed so that leaving one out is a choice. */
  refused: readonly Operation[];
}

const writeMethods = ["post", "put", "patch", "delete"];

/**
 * Compares an app's write lists with its API's contract. Every write in the
 * document must be on one list, and every listed one must be in the document.
 * Returns what is wrong, one line each, so a test can expect [].
 */
export function checkWrites(document: OpenApiDocument, lists: WriteLists): string[] {
  const base = basePath(document);
  const contract = new Set(
    Object.entries(document.paths ?? {}).flatMap(([path, item]) =>
      writeMethods
        .filter((method) => method in item)
        .map((method) => `${method.toUpperCase()} ${base}${path}`),
    ),
  );
  const key = ({ method, path }: Operation) => `${method} ${path}`;
  const allowed = new Set(lists.allowed.map(key));
  const refused = new Set(lists.refused.map(key));

  const problems: string[] = [];
  if (Object.keys(document.paths ?? {}).length === 0) {
    problems.push("the document has no paths");
  }
  for (const write of contract) {
    if (!allowed.has(write) && !refused.has(write)) {
      problems.push(`${write} is neither allowed nor refused`);
    }
  }
  for (const write of new Set([...allowed, ...refused])) {
    if (allowed.has(write) && refused.has(write)) {
      problems.push(`${write} is both allowed and refused`);
    }
    if (!contract.has(write)) {
      problems.push(`${write} isn't a write in the document`);
    }
  }
  return problems;
}

/** The path of the first server, which the document's paths are relative to. */
function basePath(document: OpenApiDocument): string {
  const { pathname } = new URL(document.servers?.[0]?.url ?? "/", "http://localhost");
  return pathname.replace(/\/$/, "");
}
