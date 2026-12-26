"use client";

import { useEffect } from "react";

/**
 * Registers the offline worker from the root layout. It renders nothing.
 */
export function ServiceWorkerRegister() {
  useEffect(() => {
    // Production only. In development a worker caches aggressively and serves
    // stale chunks, which breaks hot reload.
    if (process.env.NODE_ENV !== "production") return;
    if (!("serviceWorker" in navigator)) return;

    // A returning tab may have sent its bootstrap message to the previous
    // worker. Give the replacement its own chance to cache the current shell.
    const warm = () => {
      if (navigator.onLine) {
        navigator.serviceWorker.controller?.postMessage({ type: "warm-offline-shell" });
      }
    };
    navigator.serviceWorker.addEventListener("controllerchange", warm);
    window.addEventListener("online", warm);

    const register = () => {
      // Retry a previous incomplete warm even when this visit is signed out.
      warm();
      navigator.serviceWorker.register("/sw.js").catch((error) => {
        // A failed registration is not fatal — the app still works online —
        // but a missing or misconfigured worker should be visible.
        console.error("[sw] registration failed", error);
      });
    };

    if (document.readyState === "complete") {
      register();
    } else {
      window.addEventListener("load", register, { once: true });
    }
    return () => {
      navigator.serviceWorker.removeEventListener("controllerchange", warm);
      window.removeEventListener("online", warm);
      window.removeEventListener("load", register);
    };
  }, []);

  return null;
}
