"use client";

import { useSyncExternalStore } from "react";
import type { MessageKey } from "@/lib/i18n";

const subscribe = () => () => {};
const client = () => true;
const server = () => false;

// A slow connection can leave the HTML visible before React owns the form.
// Keep native submit disabled until onSubmit is attached, including on Enter.
export function useAuthFormReady() {
  return useSyncExternalStore(subscribe, client, server);
}

export const authTimeout = 30_000;

// A lost response can come after a successful write. Never replay a credential
// request automatically, especially one that spends a single-use invitation.
export function requestError(
  error: { status?: number } | undefined,
  fallback: MessageKey,
  uncertain: MessageKey = "auth.error.connection",
): MessageKey {
  if (error?.status === 429) return "auth.error.wait";
  return !error || error.status === 0 || (error.status ?? 0) >= 500 ? uncertain : fallback;
}
