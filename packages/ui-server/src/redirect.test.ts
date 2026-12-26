import { expect, test } from "bun:test";

import { safeReturnPath } from "./redirect";

const origin = new URL("https://app.example.com");

test.each([
  ["/pulls?state=open#top", "/pulls?state=open#top"],
  ["/", "/"],
  [undefined, "/"],
  ["https://evil.example", "/"],
  ["//evil.example", "/"],
  ["/\\evil.example", "/"],
  ["/\t/evil.example", "/"],
  ["/.//evil.example/x", "/"],
  ["/..//evil.example", "/"],
  ["/%2e//evil.example", "/"],
  ["/a/..//evil.example", "/"],
  ["/a//b", "/a//b"],
  ["javascript:alert(1)", "/"],
  ["/auth/logout", "/"],
  ["/x/../auth/logout", "/"],
])("%p returns to %p", (raw, want) => {
  expect(safeReturnPath(raw, origin)).toBe(want);
});

test("a very long path returns to the start page", () => {
  expect(safeReturnPath(`/${"a".repeat(1999)}`, origin)).toHaveLength(2000);
  expect(safeReturnPath(`/${"a".repeat(2000)}`, origin)).toBe("/");
});
