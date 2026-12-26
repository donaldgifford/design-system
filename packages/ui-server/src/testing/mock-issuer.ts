import { createHash, randomBytes } from "node:crypto";
import { exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";

export type ClientAuthMethod = "client_secret_post" | "client_secret_basic";

/**
 * How the issuer behaves: "up"; "refusing" answers every token request with
 * invalid_grant; "busy" answers them with 429 slow_down; "down" answers
 * everything with a 503; "silent" never answers.
 */
export type IssuerState = "up" | "refusing" | "busy" | "down" | "silent";

export interface MockUser {
  sub: string;
  name: string;
  groups: string[];
  /** Extra access token claims. The standard ones win. */
  claims?: Record<string, unknown>;
}

export interface MockIssuerOptions {
  port?: number;
  hostname?: string;
  /** Serves https with these PEMs. */
  tls?: { cert: string; key: string };
  /** The issuer as its clients name it. http://127.0.0.1:<port> by default. */
  publicURL?: string;
  clientId?: string;
  clientSecret?: string;
  /** In seconds. null leaves expires_in out of the answer. */
  accessTokenTtl?: number | null;
  /** Whether a refresh token works once (the default) or stays valid. */
  rotateRefreshTokens?: boolean;
  /** Makes access tokens JWTs for this audience. They are opaque otherwise. */
  apiAudience?: string;
  /** Who signs in, unless the browser's mock_user cookie names one of users. */
  user?: Partial<MockUser>;
  users?: Record<string, MockUser>;
}

export interface MockIssuer {
  readonly url: URL;
  state: IssuerState;
  /** Refresh tokens revoked, in order. */
  readonly revoked: readonly string[];
  /** How many refreshes were granted. */
  readonly refreshes: number;
  /** How the client authenticated, for each token or revocation request. */
  readonly authMethods: readonly ClientAuthMethod[];
  /** Follows an authorization URL as a browser would, to the callback URL. */
  authorize(authorizationUrl: string): Promise<URL>;
  stop(): Promise<void>;
}

interface Grant {
  redirectUri: string;
  nonce: string;
  challenge: string;
  audience: string | undefined;
  user: MockUser;
}

const sha256 = (text: string) => createHash("sha256").update(text).digest("base64url");
const oauthError = (error: string, status = 400) => Response.json({ error }, { status });

/**
 * A small OpenID provider for tests and local development: discovery, an
 * authorize endpoint that approves at once, the code and refresh grants,
 * revocation and sign-out. It records what it saw. Never use it in production.
 */
export async function startMockIssuer(options: MockIssuerOptions = {}): Promise<MockIssuer> {
  const {
    clientId = "app-ui",
    clientSecret = "client-secret",
    accessTokenTtl = 300,
    rotateRefreshTokens = true,
    apiAudience,
    users = {},
  } = options;
  const defaultUser: MockUser = {
    sub: "user-1",
    name: "Grace Hopper",
    groups: [],
    ...options.user,
  };

  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256", use: "sig" };

  const codes = new Map<string, Grant>();
  const refreshTokens = new Map<string, Pick<Grant, "audience" | "user">>();
  const revoked: string[] = [];
  const authMethods: ClientAuthMethod[] = [];
  let state: IssuerState = "up";
  let refreshes = 0;
  let base = "";

  const sign = (claims: JWTPayload, user: MockUser, audience: string | string[], typ = "JWT") =>
    new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: "k1", typ })
      .setIssuer(base)
      .setAudience(audience)
      .setSubject(user.sub)
      .setIssuedAt()
      .setExpirationTime("5m")
      .setJti(randomBytes(8).toString("hex"))
      .sign(privateKey);

  const accessToken = async (user: MockUser, audience: string | undefined): Promise<string> => {
    const audiences = [apiAudience, audience].filter((a) => a !== undefined);
    if (audiences.length === 0) {
      return `at-${randomBytes(8).toString("hex")}`;
    }
    const claims = { ...user.claims, azp: clientId, groups: user.groups, name: user.name };
    return sign(claims, user, audiences, "at+jwt");
  };

  const issue = async (user: MockUser, audience: string | undefined, nonce?: string) => {
    const refreshToken = randomBytes(16).toString("hex");
    refreshTokens.set(refreshToken, { audience, user });
    const idClaims = { name: user.name, ...(nonce === undefined ? {} : { nonce }) };
    return Response.json({
      access_token: await accessToken(user, audience),
      token_type: "Bearer",
      ...(accessTokenTtl === null ? {} : { expires_in: accessTokenTtl }),
      refresh_token: refreshToken,
      id_token: await sign(idClaims, user, clientId),
    });
  };

  // The client's credentials, from a Basic header (each part form-encoded,
  // RFC 6749, section 2.3.1) or the form body.
  const authenticate = (req: Request, form: URLSearchParams): boolean => {
    const basic = /^Basic (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
    if (basic === undefined) {
      authMethods.push("client_secret_post");
      return form.get("client_id") === clientId && form.get("client_secret") === clientSecret;
    }
    authMethods.push("client_secret_basic");
    const [id = "", secret = ""] = Buffer.from(basic, "base64").toString().split(":");
    const decode = (part: string) => decodeURIComponent(part.replaceAll("+", " "));
    return decode(id) === clientId && decode(secret) === clientSecret;
  };

  const authorizeRoute = (req: Request, query: URLSearchParams): Response => {
    const picked = /(?:^|;\s*)mock_user=([^;]+)/.exec(req.headers.get("cookie") ?? "")?.[1];
    const redirectUri = query.get("redirect_uri") ?? "";
    const code = randomBytes(12).toString("hex");
    codes.set(code, {
      redirectUri,
      nonce: query.get("nonce") ?? "",
      challenge: query.get("code_challenge") ?? "",
      audience: query.get("audience") ?? undefined,
      user: users[decodeURIComponent(picked ?? "")] ?? defaultUser,
    });
    const back = new URL(redirectUri);
    back.searchParams.set("code", code);
    back.searchParams.set("state", query.get("state") ?? "");
    back.searchParams.set("iss", base);
    return Response.redirect(back.toString(), 302);
  };

  const tokenRoute = async (req: Request): Promise<Response> => {
    const form = new URLSearchParams(await req.text());
    if (!authenticate(req, form)) {
      return oauthError("invalid_client", 401);
    }
    if (state === "refusing") {
      return oauthError("invalid_grant");
    }
    if (state === "busy") {
      return oauthError("slow_down", 429);
    }
    switch (form.get("grant_type")) {
      case "authorization_code": {
        const code = form.get("code") ?? "";
        const grant = codes.get(code);
        codes.delete(code);
        const matches =
          grant?.challenge === sha256(form.get("code_verifier") ?? "") &&
          grant.redirectUri === form.get("redirect_uri");
        return grant && matches
          ? issue(grant.user, grant.audience, grant.nonce)
          : oauthError("invalid_grant");
      }
      case "refresh_token": {
        const token = form.get("refresh_token") ?? "";
        const prior = refreshTokens.get(token);
        if (!prior) {
          return oauthError("invalid_grant");
        }
        if (rotateRefreshTokens) {
          refreshTokens.delete(token);
        }
        refreshes++;
        return issue(prior.user, prior.audience);
      }
      default:
        return oauthError("unsupported_grant_type");
    }
  };

  const revokeRoute = async (req: Request): Promise<Response> => {
    const form = new URLSearchParams(await req.text());
    if (!authenticate(req, form)) {
      return oauthError("invalid_client", 401);
    }
    const token = form.get("token") ?? "";
    revoked.push(token);
    refreshTokens.delete(token);
    return new Response(null, { status: 200 });
  };

  const discovery = () =>
    Response.json({
      issuer: base,
      authorization_endpoint: `${base}/authorize`,
      token_endpoint: `${base}/token`,
      jwks_uri: `${base}/jwks`,
      revocation_endpoint: `${base}/revoke`,
      end_session_endpoint: `${base}/logout`,
      response_types_supported: ["code"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      code_challenge_methods_supported: ["S256"],
    });

  const server = Bun.serve({
    port: options.port ?? 0,
    ...(options.hostname ? { hostname: options.hostname } : {}),
    ...(options.tls ? { tls: options.tls } : {}),
    async fetch(req) {
      if (state === "silent") {
        return new Promise<Response>(() => {});
      }
      if (state === "down") {
        return new Response("down", { status: 503 });
      }
      const url = new URL(req.url);
      switch (url.pathname) {
        case "/.well-known/openid-configuration":
          return discovery();
        case "/jwks":
          return Response.json({ keys: [jwk] });
        case "/authorize":
          return authorizeRoute(req, url.searchParams);
        case "/token":
          return tokenRoute(req);
        case "/revoke":
          return revokeRoute(req);
        case "/logout":
          return new Response("signed out");
        default:
          return new Response("not found", { status: 404 });
      }
    },
  });
  base = options.publicURL?.replace(/\/$/, "") ?? `http://127.0.0.1:${server.port}`;

  return {
    url: new URL(base),
    revoked,
    authMethods,
    get refreshes() {
      return refreshes;
    },
    get state() {
      return state;
    },
    set state(next) {
      state = next;
    },
    async authorize(authorizationUrl) {
      const res = await fetch(authorizationUrl, { redirect: "manual" });
      return new URL(res.headers.get("location") ?? "");
    },
    stop: () => server.stop(true),
  };
}
