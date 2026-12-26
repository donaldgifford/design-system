/**
 * Runs a piece of work once per key. Callers that ask while it runs share it,
 * and callers that ask soon after get the same result, if it is worth keeping.
 */
export class Once<T> {
  readonly #results = new Map<string, Promise<T>>();

  constructor(
    private readonly keepMs: number,
    private readonly worthKeeping: (result: T) => boolean,
  ) {}

  /** The result for key, if it is being worked on or was kept. */
  get(key: string): Promise<T> | undefined {
    return this.#results.get(key);
  }

  run(key: string, work: () => Promise<T>): Promise<T> {
    const found = this.get(key);
    if (found) {
      return found;
    }
    const result = work();
    this.#results.set(key, result);
    const forget = () => this.#results.delete(key);
    result.then((value) => {
      if (this.worthKeeping(value)) {
        setTimeout(forget, this.keepMs).unref();
      } else {
        forget();
      }
    }, forget);
    return result;
  }
}
