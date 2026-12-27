import { expect, test } from "bun:test";

import { checkWrites } from "./check-writes";

const document = {
  servers: [{ url: "https://api.example.com/api/v1/" }],
  paths: {
    "/items": { get: {}, post: {} },
    "/items/{id}": { parameters: [], get: {}, delete: {} },
  },
};
const create = { method: "POST", path: "/api/v1/items" } as const;
const remove = { method: "DELETE", path: "/api/v1/items/{id}" } as const;

test("is empty when every write is allowed or refused", () => {
  expect(checkWrites(document, { allowed: [create], refused: [remove] })).toEqual([]);
});

test("names a write on neither list, on both, and one that doesn't exist", () => {
  const gone = { method: "PUT", path: "/api/v1/items/{id}" } as const;
  expect(checkWrites(document, { allowed: [create, gone], refused: [create] })).toEqual([
    "DELETE /api/v1/items/{id} is neither allowed nor refused",
    "POST /api/v1/items is both allowed and refused",
    "PUT /api/v1/items/{id} isn't a write in the document",
  ]);
});

test("reads paths as they are when the document names no server", () => {
  const paths = { "/api/v1/items": { post: {} } };
  expect(checkWrites({ paths }, { allowed: [create], refused: [] })).toEqual([]);
});

test("a document with no paths doesn't pass", () => {
  expect(checkWrites({}, { allowed: [], refused: [] })).toEqual(["the document has no paths"]);
});
