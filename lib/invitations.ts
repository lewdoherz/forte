import { createHash, randomBytes, randomUUID } from "node:crypto";
import { sql, type Kysely } from "kysely";
import { z } from "zod";
import type { Database } from "./db";
import { isPlaceholderEmail } from "./auth-email";

const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const key = (email: string) => "forte-invitation:v1:" + digest(email.trim().toLowerCase());
export const INVITATION_HEADER = "x-forte-invitation";

/** Operator-only. Reissuing a code invalidates the previous one for this address. */
export async function manageInvitation(db: Kysely<Database>, address: string, action: "issue" | "revoke") {
  const email = address.trim().toLowerCase();
  if (!z.email().safeParse(email).success || isPlaceholderEmail(email)) {
    throw new Error("Enter a deliverable email address.");
  }
  const identifier = key(email);
  return db.transaction().execute(async tx => {
    // Serialize concurrent replacements, even if no invitation yet exists.
    await sql`select pg_advisory_xact_lock(hashtext(${identifier}))`.execute(tx);
    if (action === "issue" && await tx.selectFrom("app_user")
      .select("id").where(sql<string>`lower(email)`, "=", email).executeTakeFirst()) {
      throw new Error("This account already exists. Use sign-in or password recovery.");
    }
    await tx.deleteFrom("verification").where("identifier", "=", identifier).execute();
    if (action === "revoke") return null;
    const code = randomBytes(18).toString("base64url");
    const now = new Date();
    const expires = new Date(now.getTime() + 7 * 86400_000);
    await tx.insertInto("verification").values({
      id: randomUUID(), identifier, value: digest(code), expires_at: expires, created_at: now, updated_at: now,
    }).execute();
    return { code, expires };
  });
}

export function invitationProof(email: unknown, code: string | null | undefined) {
  if (typeof email !== "string" || !code || !/^[A-Za-z0-9_-]{24}$/.test(code)) return null;
  return { identifier: key(email), value: digest(code) };
}
