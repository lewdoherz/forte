import { Kysely, PostgresDialect } from "kysely";
import type { Pool } from "pg";
import type { Database } from "../../lib/db";
import { INVITATION_HEADER, manageInvitation } from "../../lib/invitations";

export async function invitationHeaders(db: Kysely<Database>, email: string) {
  const invite = await manageInvitation(db, email, "issue");
  if (!invite) throw new Error("Fixture invitation missing.");
  return new Headers({ [INVITATION_HEADER]: invite.code });
}

/** The calling browser harness owns the disposable pool and closes it. */
export async function browserInvitation(pool: Pool, email: string) {
  const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
  const headers = await invitationHeaders(db, email);
  return headers.get(INVITATION_HEADER)!;
}
