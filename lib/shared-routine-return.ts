/** Keep the capability in this tab, out of sign-in URLs and OAuth callbacks.
 * Successful sign-in returns to the preview. It never saves a copy by itself. */
const key = "forte:pending-routine";

export function rememberSharedRoutine(token: string) {
  try {
    sessionStorage.setItem(key, JSON.stringify({ token, expires: Date.now() + 15 * 60_000 }));
  } catch {
    // Storage can be disabled. Sign-in must still work.
  }
}

export function destinationAfterSignIn(): string {
  try {
    const saved = sessionStorage.getItem(key);
    if (!saved) return "/";
    sessionStorage.removeItem(key);
    const { token, expires } = JSON.parse(saved);
    if (typeof token === "string" && /^[a-zA-Z0-9_-]{10,128}$/.test(token) && expires > Date.now()) {
      return "/r/" + token;
    }
  } catch {
    // Unavailable or malformed tab state falls back to Home.
  }
  return "/";
}
