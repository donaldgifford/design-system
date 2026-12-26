import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { EncryptJWT, jwtDecrypt } from "jose";

/**
 * A signed-in user. It lives only in the sealed cookie. The field names are
 * part of the cookie's format: renaming one signs everyone out.
 */
export interface Session {
  sub: string;
  name: string;
  accessToken: string;
  /** Epoch seconds. */
  accessTokenExpiresAt: number;
  refreshToken?: string;
  idToken?: string;
  /** The session's absolute end, in epoch seconds. A refresh never moves it. */
  expiresAt: number;
}

/** Under the browser's 4 KB limit per cookie, with room for name and attributes. */
export const maxChunkBytes = 3800;
const maxChunks = 10;
/**
 * Bun answers 431 to a request with more than 16 KB of headers. A larger cookie
 * would lock the browser out of the whole app until it expired.
 */
export const maxSealedBytes = 14_000;

const alg = "dir";
const enc = "A256GCM";

/** What is encrypted: the value, and the name of the cookie it was sealed for. */
interface Payload<T> {
  v?: T;
  n?: string;
}

/**
 * One encrypted value (a JWE) in a __Host- cookie, split into numbered chunks
 * when it outgrows one.
 */
export class SealedCookie<T extends object> {
  readonly #name: string;
  readonly #keys: readonly [Uint8Array, ...Uint8Array[]];

  /** name is without the __Host- prefix. keys are newest first. */
  constructor(name: string, keys: readonly Uint8Array[]) {
    const [newest, ...older] = keys;
    if (!newest) {
      throw new Error("SealedCookie needs at least one key");
    }
    this.#name = name;
    this.#keys = [newest, ...older];
  }

  /** Encrypts value under the newest key, expiring at expiresAt (epoch seconds). */
  seal(value: T, expiresAt: number): Promise<string> {
    return new EncryptJWT({ v: value, n: this.#name })
      .setProtectedHeader({ alg, enc })
      .setIssuedAt()
      .setExpirationTime(expiresAt)
      .encrypt(this.#keys[0]);
  }

  /**
   * undefined when no key opens the token, it has expired, or it was sealed for
   * another cookie. A token with no name is from before names were sealed in,
   * and is accepted.
   */
  async open(token: string): Promise<T | undefined> {
    for (const key of this.#keys) {
      try {
        const { payload } = await jwtDecrypt<Payload<T>>(token, key, {
          keyManagementAlgorithms: [alg],
          contentEncryptionAlgorithms: [enc],
        });
        return payload.n === undefined || payload.n === this.#name ? payload.v : undefined;
      } catch {
        // The next key, if any.
      }
    }
    return undefined;
  }

  async write(c: Context, value: T, expiresAt: number): Promise<void> {
    const token = await this.seal(value, expiresAt);
    if (token.length > maxSealedBytes) {
      throw new Error(
        `${this.#name}: the sealed value is ${token.length} bytes, over the limit of ${maxSealedBytes}`,
      );
    }
    const parts = Math.ceil(token.length / maxChunkBytes);
    const maxAge = Math.max(0, expiresAt - epochSeconds());
    const had = this.#chunkCount(c);
    if (parts === 1) {
      setCookie(c, this.#name, token, attributes(maxAge));
      this.#dropChunks(c, 0, had);
      return;
    }
    for (let i = 0; i < parts; i++) {
      const chunk = token.slice(i * maxChunkBytes, (i + 1) * maxChunkBytes);
      setCookie(c, `${this.#name}.${i}`, chunk, attributes(maxAge));
    }
    this.#dropChunks(c, parts, had);
    this.#dropWhole(c);
  }

  async read(c: Context): Promise<T | undefined> {
    const whole = getCookie(c, this.#name, "host");
    if (whole !== undefined) {
      return this.open(whole);
    }
    const count = this.#chunkCount(c);
    if (count === 0) {
      return undefined;
    }
    const chunks = Array.from({ length: count }, (_, i) =>
      getCookie(c, `${this.#name}.${i}`, "host"),
    );
    return this.open(chunks.join(""));
  }

  clear(c: Context): void {
    this.#dropWhole(c);
    this.#dropChunks(c, 0, this.#chunkCount(c));
  }

  #chunkCount(c: Context): number {
    let count = 0;
    while (count < maxChunks && getCookie(c, `${this.#name}.${count}`, "host") !== undefined) {
      count++;
    }
    return count;
  }

  #dropWhole(c: Context): void {
    if (getCookie(c, this.#name, "host") !== undefined) {
      deleteCookie(c, this.#name, attributes(0));
    }
  }

  #dropChunks(c: Context, from: number, to: number): void {
    for (let i = from; i < to; i++) {
      deleteCookie(c, `${this.#name}.${i}`, attributes(0));
    }
  }
}

function attributes(maxAge: number) {
  return {
    prefix: "host",
    httpOnly: true,
    secure: true,
    sameSite: "Lax",
    path: "/",
    maxAge,
  } as const;
}

export function epochSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
