import { expect, test } from "bun:test";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const systemPackage = "@donaldgifford/design-system";
const serverPackage = "@donaldgifford/ui-server";

async function importsIn(glob: string): Promise<string[]> {
  const files = [...new Bun.Glob(glob).scanSync({ cwd: root })];
  expect(files.length).toBeGreaterThan(0);
  const found = await Promise.all(
    files.map(async (file) => {
      const source = await Bun.file(join(root, file)).text();
      const specifiers = source.matchAll(/(?:from|import|require)\s*\(?\s*["']([^"']+)["']/g);
      return [...specifiers].map(([, specifier]) => `${file}: ${specifier}`);
    }),
  );
  return found.flat();
}

// The two packages are versioned apart, so neither may lean on the other
// (DESIGN-0001). A relative path out of the package counts too.
test("the design system does not import ui-server", async () => {
  const imports = await importsIn("src/**/*.{ts,tsx}");
  expect(
    imports.filter((i) => i.includes(serverPackage) || i.includes("packages/ui-server")),
  ).toEqual([]);
});

test("ui-server does not import the design system", async () => {
  const imports = await importsIn("packages/ui-server/src/**/*.ts");
  expect(imports.filter((i) => i.includes(systemPackage) || i.includes("../../../"))).toEqual([]);
});
