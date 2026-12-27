import { expect, test } from "bun:test";

test("tests run without the design system's fake DOM", () => {
  expect("window" in globalThis).toBe(false);
});
