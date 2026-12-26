import { describe, expect, test } from "bun:test";
import { UnsecuredJWT } from "jose";

import { groupsOf, noAccessPage } from "./access";

const tokenWith = (claims: Record<string, unknown>) => new UnsecuredJWT(claims).encode();

describe("groupsOf", () => {
  test.each([
    ["a list", tokenWith({ groups: ["users", "admins"] }), ["users", "admins"]],
    ["a list with other values", tokenWith({ groups: ["users", 7, null] }), ["users"]],
    ["no claim", tokenWith({}), []],
    ["a claim that isn't a list", tokenWith({ groups: "users" }), []],
    ["an opaque token", "at-1234", []],
  ])("%s", (_, token, groups) => {
    expect(groupsOf(token)).toEqual(groups);
  });
});

describe("noAccessPage", () => {
  test("says who is signed in, which groups let them in, and offers sign-out", () => {
    const page = noAccessPage({ app: "Widgets", name: "Grace", groups: ["users", "admins"] });
    expect(page).toContain("<h1>No access to Widgets</h1>");
    expect(page).toContain("signed in as Grace,");
    expect(page).toContain("<code>users</code> or <code>admins</code>");
    expect(page).toContain('<form method="post" action="/auth/logout">');
  });

  test("escapes every value", () => {
    const bad = `<img src=x onerror="alert('1')">&`;
    const page = noAccessPage({ app: bad, name: bad, groups: [bad] });
    expect(page).not.toContain("<img");
    expect(page).toContain("&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt;&amp;");
  });
});
