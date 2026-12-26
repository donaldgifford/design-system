import { Hono, type MiddlewareHandler } from "hono";

import { type Env, loadConfig, readOidc, readServer, readSession } from "../config";
import type { Logger } from "../log";
import { createSignIn, type SignIn, type SignInOptions } from "../oidc";
import { SealedCookie, type Session } from "../session";
import { Browser, type MockIssuer } from "../testing";
import { validEnv } from "./env";

export const cookies = { session: "app_session", login: "app_login" };

export interface LogLine {
  level: string;
  msg: string;
  attrs: Record<string, unknown> | undefined;
}

const readAll = (env: Env) => ({
  ...readServer(env),
  ...readSession(env, { keyLabel: "app session v1" }),
  oidc: readOidc(env),
});

const statuses = { token: 200, none: 401, unavailable: 503 } as const;

/**
 * An app with sign-in only, and the browser using it. /token answers what
 * SignIn.token gave the request, and /session what SignIn.session did.
 */
export function signInApp<X extends object = Record<never, never>>(
  issuer: Pick<MockIssuer, "url">,
  options: Partial<Omit<SignInOptions<X>, "config">> & {
    env?: Record<string, string>;
    middleware?: MiddlewareHandler[];
  } = {},
) {
  const { env, middleware = [], ...rest } = options;
  const config = loadConfig({ ...validEnv, OIDC_ISSUER: issuer.url.href, ...env }, readAll);
  const lines: LogLine[] = [];
  const log: Logger = (level, msg, attrs) => lines.push({ level, msg, attrs });
  const signIn: SignIn<X> = createSignIn<X>({ config, cookies, log, ...rest });

  const app = new Hono();
  for (const handler of middleware) {
    app.use(handler);
  }
  signIn.mount(app);
  app.get("/token", async (c) => {
    const result = await signIn.token(c);
    return c.text(result.kind === "token" ? result.token : result.kind, statuses[result.kind]);
  });
  app.get("/session", async (c) => c.json((await signIn.session(c)) ?? null));

  const browser = new Browser(app);
  const sealed = new SealedCookie<Session & X>(cookies.session, config.sessionKeys);
  const name = `__Host-${cookies.session}`;

  return {
    app,
    config,
    signIn,
    browser,
    lines,
    warnings: () => lines.filter(({ level }) => level === "warn"),
    session: () => sealed.open(browser.cookie(name) ?? ""),
    /** Replaces the browser's session with an edited copy. */
    async editSession(edit: (session: Session & X) => Session & X): Promise<void> {
      const session = await sealed.open(browser.cookie(name) ?? "");
      if (!session) {
        throw new Error("nobody is signed in");
      }
      const edited = edit(session);
      browser.jar.set(name, await sealed.seal(edited, edited.expiresAt));
    },
    loginCookies: () =>
      [...browser.jar.keys()].filter((key) => key.startsWith(`__Host-${cookies.login}`)),
  };
}
