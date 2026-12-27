/** The part of fetch used to reach an app's API, so a test can stand in for it. */
export type UpstreamFetch = (url: URL, init: RequestInit) => Promise<Response>;
