// An app that isn't traced installs no OpenTelemetry package, so nothing but
// ./telemetry may need one.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import manifest from "../package.json";

const root = join(import.meta.dir, "..");
let app = "";

// An app's node_modules with this package and its required dependencies only.
beforeAll(async () => {
  app = await mkdtemp(join(tmpdir(), "ui-server-"));
  const installed = join(app, "node_modules");
  const copy = join(installed, manifest.name);
  await mkdir(copy, { recursive: true });
  await cp(join(root, "package.json"), join(copy, "package.json"));
  await cp(join(root, "src"), join(copy, "src"), { recursive: true });
  for (const name of ["hono", ...Object.keys(manifest.dependencies)]) {
    await symlink(join(root, "node_modules", name), join(installed, name));
  }
});

afterAll(() => rm(app, { recursive: true }));

async function load(entry: string): Promise<{ code: number; stderr: string }> {
  const script = `await import(${JSON.stringify(entry)})`;
  const run = Bun.spawn([process.execPath, "--no-install", "-e", script], {
    cwd: app,
    stderr: "pipe",
  });
  const [code, stderr] = await Promise.all([run.exited, new Response(run.stderr).text()]);
  return { code, stderr };
}

const entries = Object.keys(manifest.exports)
  .filter((entry) => entry !== "./package.json")
  .map((entry) => entry.replace(".", manifest.name));

test.each(entries)("%s", async (entry) => {
  const { code, stderr } = await load(entry);
  if (entry.endsWith("/telemetry")) {
    expect(stderr).toMatch(/Cannot find (module|package) '@/);
  } else {
    expect({ code, stderr }).toEqual({ code: 0, stderr: "" });
  }
});
