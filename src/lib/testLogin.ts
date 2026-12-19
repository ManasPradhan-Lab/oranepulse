// Test logins (local testing only): on when AUTH_TEST_LOGINS=true AND the app is opened as localhost/127.0.0.1 over http,
// so a hosted copy never shows them even if the setting is copied by mistake.
export function testLoginsAllowed(host: string | null | undefined, env = process.env) {
  if (env.AUTH_TEST_LOGINS !== "true" || env.COOKIE_SECURE === "true") return false;
  const h = (host ?? "").toLowerCase().replace(/:\d+$/, "");
  return h === "localhost" || h === "127.0.0.1" || h === "[::1]";
}
