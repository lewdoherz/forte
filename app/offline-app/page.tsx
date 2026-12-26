import { OfflineAppShell } from "@/components/offline-app-shell";

/**
 * Zero-user-data offline app shell.
 *
 * The warm request reaches this page with credentials removed by proxy.ts.
 * On an offline cold launch, the service worker serves this route
 * and the client boots entirely from account-scoped IndexedDB.
 */
export default function OfflineAppPage() {
  return <OfflineAppShell />;
}
