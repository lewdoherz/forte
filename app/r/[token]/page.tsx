import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { resolveRoutineShare } from "@/lib/share";
import { getVocabularies } from "@/lib/exercises";
import { getI18n } from "@/lib/i18n/server";
import { SharedRoutineView } from "@/components/shared-routine-view";
import { getSession } from "@/lib/auth-session";
import { SaveSharedRoutine } from "@/components/save-shared-routine";

/**
 * A shared routine, readable by anyone holding the token — no session, no
 * account. It lives at the app root rather than under `(app)` precisely because
 * that boundary calls `requireSession` and would redirect a signed-out visitor
 * to sign-in before the token could be read.
 *
 * Viewing the page never writes. The optional viewer ID guards against an
 * account change between preview and save. The server rechecks both.
 *
 * Never cached: a link must stop working the moment it is revoked (or when it
 * expires), so every request re-reads the token's current state.
 */
export const dynamic = "force-dynamic";

// The URL is a capability, not a published page: keep it out of search indexes
// so a shared link cannot surface to someone who was never given it.
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function SharedRoutinePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const routine = await resolveRoutineShare(db, token);
  // An invalid, revoked or expired token is a plain 404: the route reveals
  // nothing about whether a routine exists behind a token that does not work.
  if (!routine) notFound();

  // The locale comes from the same cookie/header resolution as every other
  // route, so a signed-out reader still gets their own language; the view takes
  // it as a prop and needs no provider.
  const i18n = await getI18n();
  const [{ muscles }, session] = await Promise.all([getVocabularies(db), getSession()]);

  return (
    <SharedRoutineView routine={routine} muscles={muscles} i18n={i18n}
      action={<SaveSharedRoutine viewerId={session?.user.id} />} />
  );
}
