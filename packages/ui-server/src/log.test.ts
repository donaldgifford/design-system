import { afterEach, expect, spyOn, test } from "bun:test";

import { discardLogger, jsonLogger } from "./log";

const out = spyOn(console, "log").mockImplementation(() => {});
const err = spyOn(console, "error").mockImplementation(() => {});

afterEach(() => {
  out.mockClear();
  err.mockClear();
});

test("info goes to stdout as one JSON line", () => {
  jsonLogger("info", "listening", { port: 3000 });
  expect(err).not.toHaveBeenCalled();
  const line = JSON.parse(String(out.mock.calls[0]?.[0]));
  expect(line).toMatchObject({ level: "info", msg: "listening", port: 3000 });
  expect(Date.parse(line.time)).toBeGreaterThan(0);
});

test("warnings and errors go to stderr", () => {
  jsonLogger("warn", "a");
  jsonLogger("error", "b");
  expect(out).not.toHaveBeenCalled();
  expect(err).toHaveBeenCalledTimes(2);
});

test("discardLogger writes nothing", () => {
  discardLogger("error", "x");
  expect(err).not.toHaveBeenCalled();
});
