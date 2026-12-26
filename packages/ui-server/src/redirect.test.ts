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
  ["javascript:alert(1)", "/"],
  ["/auth/logout", "/"],
  ["/x/../auth/logout", "/"],
])("%p returns to %p", (raw, want) => {
  expect(safeReturnPath(raw, origin)).toBe(want);
});
