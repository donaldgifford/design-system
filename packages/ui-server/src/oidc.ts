import type { Context, Hono } from "hono";
import { getCookie } from "hono/cookie";
import { decodeJwt } from "jose";
import * as client from "openid-client";

import type { OidcConfig, ServerConfig, SessionConfig } from "./config";
import { Issuer, type Outcome } from "./issuer";
import type { Logger } from "./log";
import { Once } from "./once";
import { safeReturnPath } from "./redirect";
import { epochSeconds, SealedCookie, type Session } from "./session";

export { groupsOf, type NoAccess, noAccessPage } from "./access";

/** An ID token's claims. */
export interface Claims {
  sub: string;
  [name: string]: unknown;
}

/**
 * The access token for a request. "none" means signing in again is needed.
 * "unavailable" means the token has expired and the issuer can't be reached to
 * renew it; the session is kept.
 */
export type TokenResult =
  | { kind: "token"; token: string }
  | { kind: "none" }
  | { kind: "unavailable" };

export interface SignInOptions<X extends object> {
  config: Pick<ServerConfig, "publicUrl"> & SessionConfig & { oidc: OidcConfig };
  /**
   * Cookie names, without the __Host- prefix. Changing the session's name signs
   * everyone out.
   */
  cookies: { session: string; login: string };
  log: Logger;
  /**
   * The app's own session fields. It runs at sign-in and at each refresh, so
   * they follow the token. If a refresh brings no new ID token, claims are the
   * last one's, or only sub and name when the session doesn't keep it. A
   * session from before the app had a field lacks it until the next refresh.
   */
  extra?: (tokens: { accessToken: string; claims: Claims }) => X;
  /**
   * Who may use the app: true, or the HTML to show instead, such as
   * noAccessPage(). It runs at sign-in only. The API enforces access.
   */
  admit?: (session: Session & X) => true | string;
  /**
   * How the issuer is told who signs out. "client_id" keeps the ID token out of
   * the cookie and the URL, but the issuer may ask the user to confirm.
   */
  signOut?: "id_token_hint" | "client_id";
}

export interface SignIn<X extends object> {
  /** Adds /auth/login, /auth/callback and /auth/logout. */
  mount(app: Hono): void;
  session(c: Context): Promise<(Session & X) | undefined>;
  /** The request's access token, renewed when it is about to expire. */
  token(c: Context): Promise<TokenResult>;
  /** Whether the issuer has been discovered, for a health check. */
  ready(): Promise<boolean>;
}

/** What /auth/callback needs from /auth/login, in a sealed cookie of its own. */
interface LoginAttempt {
  verifier: string;
  state: string;
  nonce: string;
  returnTo: string;
}

type Tokens = client.TokenEndpointResponse & client.TokenEndpointResponseHelpers;

/** How long a sign-in may take at the issuer. */
const loginTtlSeconds = 600;
/** Abandoned sign-ins must not grow the request headers without limit. */
const maxLoginAttempts = 5;
/** A token with less time than this is renewed before it is used. */
const refreshSkewSeconds = 60;
/**
 * How long an exchange or refresh is shared after it ends, for requests the
 * browser sent before it had the new cookie.
 */
const shareMs = 30_000;

/**
 * Sign-in through an OIDC issuer: the authorization code flow with PKCE, with
 * the session in a sealed cookie.
 */
export function createSignIn<X extends object = Record<never, never>>(
  options: SignInOptions<X>,
): SignIn<X> {
  const { config, cookies, log, extra, admit, signOut = "id_token_hint" } = options;
  const { publicUrl, sessionKeys, oidc } = config;
  const issuer = new Issuer(oidc, log);
  const sessions = new SealedCookie<Session & X>(cookies.session, sessionKeys);

  // An issuer redeems a code once, and may accept a refresh token once, so
  // requests that arrive together share the result. This is per process.
  const answered = (outcome: Outcome<Session & X>) => outcome.kind !== "unavailable";
  const exchanges = new Once<Outcome<Session & X>>(shareMs, answered);
  const refreshes = new Once<Outcome<Session & X>>(shareMs, answered);

  const sessionFrom = (
    tokens: Tokens,
    claims: Claims,
    base: Pick<Session, "sub" | "name" | "expiresAt" | "refreshToken" | "idToken">,
  ): Session & X => {
    const accessToken = tokens.access_token;
    const refreshToken = tokens.refresh_token ?? base.refreshToken;
    const idToken = signOut === "id_token_hint" ? (tokens.id_token ?? base.idToken) : undefined;
    return {
      // Without extra, X has no fields.
      ...(extra?.({ accessToken, claims }) ?? ({} as X)),
      sub: base.sub,
      name: base.name,
      accessToken,
      accessTokenExpiresAt: epochSeconds() + (tokens.expiresIn() ?? 0),
      expiresAt: base.expiresAt,
      ...(refreshToken ? { refreshToken } : {}),
      ...(idToken ? { idToken } : {}),
    };
  };

  const loginCookie = (name: string) => new SealedCookie<LoginAttempt>(name, sessionKeys);
  // Each attempt has its own cookie, so two tabs can sign in at once.
  const attemptCookie = (state: string) => loginCookie(`${cookies.login}_${state.slice(0, 8)}`);

  const dropOldAttempts = (c: Context): void => {
    const prefix = `__Host-${cookies.login}_`;
    const ids = Object.keys(getCookie(c))
      .filter((name) => name.startsWith(prefix))
      .map((name) => /^[\w-]{8}(?=\.\d+$|$)/.exec(name.slice(prefix.length))?.[0])
      .filter((id) => id !== undefined);
    const attempts = new Set(ids);
    if (attempts.size >= maxLoginAttempts) {
      for (const id of attempts) {
        attemptCookie(id).clear(c);
      }
    }
  };

  const findAttempt = async (c: Context, state: string) => {
    // The plain name is what servers before this package set. It matters only
    // to a sign-in that is under way while an app moves over.
    for (const cookie of [attemptCookie(state), loginCookie(cookies.login)]) {
      const attempt = await cookie.read(c);
      if (attempt?.state === state) {
        return { attempt, cookie };
      }
    }
    return undefined;
  };

  const login = async (c: Context): Promise<Response> => {
    const attempt: LoginAttempt = {
      verifier: client.randomPKCECodeVerifier(),
      state: client.randomState(),
      nonce: client.randomNonce(),
      returnTo: safeReturnPath(c.req.query("return_to"), publicUrl),
    };
    const codeChallenge = await client.calculatePKCECodeChallenge(attempt.verifier);
    const target = await issuer.attempt("sign-in", async (configuration) =>
      client.buildAuthorizationUrl(configuration, {
        // The operator's parameters first, so the flow's own always win.
        ...oidc.authorizationParams,
        redirect_uri: new URL("/auth/callback", publicUrl).toString(),
        scope: oidc.scopes,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
        state: attempt.state,
        nonce: attempt.nonce,
      }),
    );
    if (target.kind !== "ok") {
      return tryAgainLater(c);
    }
    dropOldAttempts(c);
    await attemptCookie(attempt.state).write(c, attempt, epochSeconds() + loginTtlSeconds);
    return c.redirect(target.value.toString(), 302);
  };

  const exchange = (attempt: LoginAttempt, callback: URL): Promise<Outcome<Session & X>> => {
    const key = JSON.stringify([attempt.state, callback.searchParams.get("code")]);
    return exchanges.run(key, () =>
      issuer.attempt("sign-in callback", async (configuration) => {
        const tokens = await client.authorizationCodeGrant(configuration, callback, {
          pkceCodeVerifier: attempt.verifier,
          expectedState: attempt.state,
          expectedNonce: attempt.nonce,
          idTokenExpected: true,
        });
        const claims = tokens.claims();
        if (!claims) {
          throw new Error("the issuer sent no ID token");
        }
        return sessionFrom(tokens, claims, {
          sub: claims.sub,
          name: displayName(claims),
          expiresAt: epochSeconds() + config.sessionTtlSeconds,
        });
      }),
    );
  };

  const callback = async (c: Context): Promise<Response> => {
    const found = await findAttempt(c, c.req.query("state") ?? "");
    if (!found) {
      return c.text(
        "This sign-in expired or wasn't started here. Start again at /auth/login.",
        400,
      );
    }
    // The issuer sent the browser to PUBLIC_URL. Behind a proxy the request may
    // name an internal host, so the URL is rebuilt.
    const { search } = new URL(c.req.url);
    const outcome = await exchange(found.attempt, new URL(`/auth/callback${search}`, publicUrl));
    if (outcome.kind === "unavailable") {
      // The attempt is kept, so reloading the page can still finish it.
      return tryAgainLater(c);
    }
    found.cookie.clear(c);
    if (outcome.kind === "refused") {
      return c.text("Sign-in failed. Start again at /auth/login.", 400);
    }

    const session = outcome.value;
    const admitted = admit?.(session) ?? true;
    if (admitted !== true) {
      // No session, or the page would send them straight back to the issuer.
      sessions.clear(c);
      log("info", "signed in without access", { sub: session.sub });
      return c.html(admitted, 403);
    }
    await sessions.write(c, session, session.expiresAt);
    log("info", "signed in", { sub: session.sub });
    return c.redirect(found.attempt.returnTo, 302);
  };

  const logout = async (c: Context): Promise<Response> => {
    // Another site must not be able to sign our users out.
    if (c.req.header("origin") !== publicUrl.origin) {
      return c.text("Forbidden", 403);
    }
    const session = await sessions.read(c);
    sessions.clear(c);

    const refreshToken = session?.refreshToken;
    if (refreshToken) {
      await issuer.attempt("revoking the refresh token", async (configuration) => {
        if (configuration.serverMetadata().revocation_endpoint) {
          await client.tokenRevocation(configuration, refreshToken, {
            token_type_hint: "refresh_token",
          });
        }
      });
    }
    const idToken = signOut === "id_token_hint" ? session?.idToken : undefined;
    const target = await issuer.attempt("sign-out", async (configuration) =>
      configuration.serverMetadata().end_session_endpoint
        ? client.buildEndSessionUrl(configuration, {
            client_id: oidc.clientId,
            post_logout_redirect_uri: new URL("/", publicUrl).toString(),
            ...(idToken ? { id_token_hint: idToken } : {}),
          }).href
        : "/",
    );
    return c.redirect(target.kind === "ok" ? target.value : "/", 303);
  };

  const refresh = (session: Session, refreshToken: string): Promise<Outcome<Session & X>> =>
    refreshes.run(refreshToken, () =>
      issuer.attempt("token refresh", async (configuration) => {
        const tokens = await client.refreshTokenGrant(configuration, refreshToken);
        const { sub, name, idToken } = session;
        const lastClaims = idToken ? decodeJwt(idToken) : { name };
        return sessionFrom(tokens, tokens.claims() ?? { ...lastClaims, sub }, session);
      }),
    );

  return {
    mount(app) {
      app.get("/auth/login", login);
      app.get("/auth/callback", callback);
      app.post("/auth/logout", logout);
    },

    session: (c) => sessions.read(c),

    async token(c) {
      const session = await sessions.read(c);
      if (!session) {
        return { kind: "none" };
      }
      const { accessToken, accessTokenExpiresAt, refreshToken } = session;
      if (accessTokenExpiresAt - epochSeconds() > refreshSkewSeconds) {
        return { kind: "token", token: accessToken };
      }
      const refreshed = refreshToken ? await refresh(session, refreshToken) : undefined;
      if (refreshed?.kind === "ok") {
        await sessions.write(c, refreshed.value, refreshed.value.expiresAt);
        return { kind: "token", token: refreshed.value.accessToken };
      }
      if (accessTokenExpiresAt > epochSeconds()) {
        return { kind: "token", token: accessToken };
      }
      // The cookie stays. Another request may just have replaced it, and
      // deleting it here would undo that.
      return { kind: refreshed?.kind === "unavailable" ? "unavailable" : "none" };
    },

    async ready() {
      return (await issuer.attempt("issuer discovery", async () => true)).kind === "ok";
    },
  };
}

function tryAgainLater(c: Context): Response {
  return c.text("Sign-in isn't available right now. Try again in a moment.", 503, {
    "retry-after": "10",
  });
}

function displayName(claims: Claims): string {
  const names = [claims.name, claims.preferred_username, claims.email];
  const isText = (name: unknown): name is string => typeof name === "string" && name !== "";
  return names.find(isText) ?? claims.sub;
}
