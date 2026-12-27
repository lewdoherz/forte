// Preloaded only in disposable browser test servers. Exercise the provider
// failure path without sending any fixture message to an external service.
const originalFetch = globalThis.fetch;
globalThis.fetch = Object.assign(async (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === "api.resend.com") {
    return Response.json({ message: "Mail rejected by browser fixture" }, { status: 401 });
  }
  return originalFetch(input, init);
}, originalFetch);
