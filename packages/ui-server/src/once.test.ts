import { expect, test } from "bun:test";

import { Once } from "./once";

function counter() {
  let calls = 0;
  return async () => {
    await Bun.sleep(1);
    return ++calls;
  };
}

test("calls at the same time share one run, and later ones its result", async () => {
  const once = new Once<number>(1000, () => true);
  const work = counter();
  expect(await Promise.all([once.run("a", work), once.run("a", work)])).toEqual([1, 1]);
  expect(await once.run("a", work)).toBe(1);
  expect(await once.run("b", work)).toBe(2);
});

test("a result is dropped after keepMs", async () => {
  const once = new Once<number>(5, () => true);
  const work = counter();
  await once.run("a", work);
  await Bun.sleep(20);
  expect(await once.run("a", work)).toBe(2);
});

test("a result not worth keeping, or an error, is dropped at once", async () => {
  const once = new Once<number>(1000, () => false);
  const work = counter();
  await once.run("a", work);
  expect(await once.run("a", work)).toBe(2);

  const fails = () => Promise.reject(new Error("no"));
  expect(once.run("b", fails)).rejects.toThrow("no");
  await Bun.sleep(1);
  expect(await once.run("b", work)).toBe(3);
});
