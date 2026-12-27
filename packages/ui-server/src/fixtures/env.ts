// The environment of a made-up app, shared by the package's tests.
export const testKey = "k".repeat(32);

export const validEnv = {
  OIDC_ISSUER: "https://idp.example.com/realms/app",
  OIDC_CLIENT_ID: "app-ui",
  OIDC_CLIENT_SECRET: "client-secret",
  API_UPSTREAM: "http://app-api:80",
  PUBLIC_URL: "https://app.example.com",
  UI_SESSION_KEYS: testKey,
};
