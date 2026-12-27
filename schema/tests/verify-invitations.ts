import assert from "node:assert/strict";
import { createTestDatabase } from "./harness";
import { INVITATION_HEADER, invitationProof, manageInvitation } from "../../lib/invitations";

// A mail provider can reject the message after a successful registration.
// Exercise that case deterministically without sending to a real service.
process.env.EMAIL_API_KEY = "re_invitation_fixture";
process.env.EMAIL_FROM = "Forte <test@example.test>";
const originalFetch = globalThis.fetch;
let rejectedMail = 0;
globalThis.fetch = Object.assign(async (input: Parameters<typeof fetch>[0]) => {
  assert.equal(input instanceof Request ? input.url : String(input), "https://api.resend.com/emails");
  rejectedMail++;
  return Response.json({ message: "mail rejected by fixture" }, { status: 401 });
}, originalFetch);
const { createAuth } = await import("../../lib/auth");
const { db, query, close, dialect } = await createTestDatabase();
const auth = createAuth(db);
const email = "invited@example.test";
const password = "test-account-password";
const origin = "http://localhost:3000";
const post = (email: string, code = "", pwd = password) => auth.handler(
  new Request(origin + "/api/auth/sign-up/email", {
    method: "POST",
    headers: { origin, "content-type": "application/json", [INVITATION_HEADER]: code },
    body: JSON.stringify({ name: "Fixture", email, password: pwd }),
  }),
);
async function denied(response: Response) {
  assert.equal(response.status, 403);
  assert.equal((await response.json()).code, "INVITATION_REQUIRED");
  assert.equal(response.headers.get("set-cookie"), null);
}
async function issue(address = email) {
  const invitation = await manageInvitation(db, address, "issue");
  assert(invitation);
  return invitation.code;
}

try {
  await denied(await post(email));
  await denied(await post(email, "A".repeat(24)));
  await assert.rejects(issue("test@social.placeholder.invalid"));
  const code = await issue("  INVITED@example.test ");
  const proof = invitationProof(email, code)!;
  const row = await db.selectFrom("verification").selectAll()
    .where("identifier", "=", proof.identifier).executeTakeFirstOrThrow();
  assert(!JSON.stringify(row).includes(code) && !JSON.stringify(row).includes(email));
  assert.equal(row.expires_at.getTime() - row.created_at.getTime(), 7 * 86400_000);
  await denied(await post("someone-else@example.test", code));
  await denied(await post(email, code.slice(0, 18)));
  await denied(await post(email, "A".repeat(24)));
  assert.equal((await post(email, code, "short")).status, 400);
  assert(await db.selectFrom("verification").where("id", "=", row.id).select("id").executeTakeFirst());
  console.log("PASS private, address-bound invitation and retry after validation failure");

  const next = await issue();
  await denied(await post(email, code));
  await manageInvitation(db, email, "revoke");
  await denied(await post(email, next));
  const expired = await issue();
  await db.updateTable("verification").set({ expires_at: new Date(0) })
    .where("identifier", "=", proof.identifier).execute();
  await denied(await post(email, expired));
  assert.equal((await db.selectFrom("app_user").select("id").execute()).length, 0);
  console.log("PASS replacement, revocation and expiry leave no account");

  const valid = await issue();
  // Fail the credential insert after the account creation hook has claimed the code.
  await query("alter table account add constraint fixture_failure check (provider_id <> 'credential')");
  const failed = await post(email, valid);
  assert(!failed.ok);
  await query("alter table account drop constraint fixture_failure");
  assert.equal((await db.selectFrom("app_user").select("id").execute()).length, 0);
  assert(await db.selectFrom("verification").where("identifier", "=", proof.identifier).select("id").executeTakeFirst());
  console.log("PASS failed credential insert rolls back the account and invitation claim");

  assert.equal(rejectedMail, 0);
  const results = await Promise.all([post(email.toUpperCase(), valid), post(email, valid)]);
  assert.equal(rejectedMail, 1);
  assert.equal(results.filter(r => r.ok).length, 1);
  assert(results.find(r => r.ok)?.headers.get("set-cookie")?.includes("session_token="));
  console.log("PASS rejected verification mail preserves the invited signup response and session cookie");
  const account = await db.selectFrom("app_user").selectAll().execute();
  assert.equal(account.length, 1);
  assert.equal(account[0].email, email);
  assert.equal((await db.selectFrom("account").select("id").execute()).length, 1);
  assert.equal((await db.selectFrom("session").select("id").execute()).length, 1);
  assert(!await db.selectFrom("verification").select("id").where("identifier", "=", proof.identifier).executeTakeFirst());
  await denied(await post(email, valid));
  await denied(await post(email));
  await assert.rejects(issue(email));
  await manageInvitation(db, email, "revoke");
  const login = await auth.api.signInEmail({ body: { email, password } });
  assert.equal(login.user.id, account[0].id);
  console.log("PASS concurrent registration creates one identity, replay denied and existing sign-in preserved (" + dialect + ")");
} finally {
  globalThis.fetch = originalFetch;
  await close();
}
