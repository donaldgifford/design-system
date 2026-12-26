import { expect, test } from "bun:test";

import { pathMatcher } from "./path-template";

const matches = pathMatcher("/items/{id}/run");

test.each(["/items/42/run", "/items/a-b.c/run", "/items/a%20b/run", "/items/a..b/run"])(
  "%s matches",
  (path) => {
    expect(matches(path)).toBe(true);
  },
);

test.each([
  "/items/a%2F..%2Fb/run",
  "/items/a%2fb/run",
  "/items/a%5Cb/run",
  "/items/a\\b/run",
  "/items/../run",
  "/items/%2E%2e/run",
  "/items/./run",
  "/items//run",
  "/items/%zz/run",
  "/items/42",
  "/items/42/run/",
  "/items/42/run/x",
  "/items/42/RUN",
  "/x/items/42/run",
])("%s doesn't", (path) => {
  expect(matches(path)).toBe(false);
});

test("a path without parameters matches only itself", () => {
  expect(pathMatcher("/runs")("/runs")).toBe(true);
  expect(pathMatcher("/r.ns")("/runs")).toBe(false);
});
