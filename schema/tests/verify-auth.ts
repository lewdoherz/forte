import { invitationHeaders } from "./invitation-fixture";
import { createAuth } from "../../lib/auth";
import { createTestDatabase } from "./harness";

let failed = 0;
const out: string[] = [];

function check(name: string, cond: boolean, extra = "") {
  if (!cond) failed++;
  out.push(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? `  [${extra}]` : ""}`);
}

async function expectFail(label: string, fn: () => Promise<unknown>) {
  try {
    await fn();
    failed++;
    out.push(`FAIL  ${label}  [expected an error]`);
  } catch {
    out.push(`PASS  ${label}`);
  }
}

const { db, query, close, dialect } = await createTestDatabase();
check(`schema migrations apply (${dialect})`, true);

const tables = await query<{ table_name: string }>(
  `select table_name from information_schema.tables where table_schema = 'public' order by table_name`,
);
const names = tables.rows.map((r) => r.table_name);
check("21 tables created", names.length === 21, `n=${names.length}`);
check(
  "auth tables exist",
  ["account", "session", "verification"].every((t) => names.includes(t)),
  names.filter((t) => ["account", "session", "verification"].includes(t)).join(","),
);

// ---- rate limit storage (0009) ---------------------------------------------
// Better Auth only expects this table when `rateLimit.storage = "database"`, so
// its presence and shape are what make persisted limits possible at all.
check("rate limit table exists", names.includes("rate_limit"));

const rateLimitColumns = await query<{
  column_name: string;
  is_nullable: string;
  data_type: string;
}>(
  `select column_name, is_nullable, data_type from information_schema.columns
    where table_schema = 'public' and table_name = 'rate_limit'`,
);
const rateLimitColumnNames = rateLimitColumns.rows.map((r) => r.column_name);
check(
  "rate limit table has the columns Better Auth writes",
  ["key", "count", "last_request"].every((c) => rateLimitColumnNames.includes(c)),
  rateLimitColumnNames.join(","),
);
check(
  "rate limit columns are not nullable",
  rateLimitColumns.rows
    .filter((r) => ["key", "count", "last_request"].includes(r.column_name))
    .every((r) => r.is_nullable === "NO"),
);
check(
  "last_request is a bigint",
  // Epoch milliseconds do not fit in int4, and Better Auth reads the field as a
  // bigint.
  rateLimitColumns.rows.some((r) => r.column_name === "last_request" && r.data_type === "bigint"),
  rateLimitColumns.rows.map((r) => `${r.column_name}:${r.data_type}`).join(","),
);

// One row per client+path bucket: the limiter reads, then increments, by key, so
// a duplicate key is a bug rather than a state it should tolerate.
await query(`insert into rate_limit ("key", "count", "last_request") values ('1.2.3.4|/sign-in/email', 1, 1)`);
await expectFail("duplicate rate limit key is rejected", () =>
  query(`insert into rate_limit ("key", "count", "last_request") values ('1.2.3.4|/sign-in/email', 1, 1)`),
);

// ---- username nullable + email_verified default (0004) ---------------------
await query(`insert into app_user (email) values ('anon@example.com')`);
const anon = await query<{ username: string | null; email_verified: boolean }>(
  `select username, email_verified from app_user where email = 'anon@example.com'`,
);
check("username is nullable (0004)", anon.rows[0]?.username === null);
check("email_verified defaults false", anon.rows[0]?.email_verified === false);

// ---- session constraints ---------------------------------------------------
const anonId = (await query<{ id: string }>(`select id from app_user where email = 'anon@example.com'`)).rows[0].id;
await query(`insert into session (user_id, token, expires_at) values ($1,'tok-dup',now())`, [anonId]);
await expectFail("rejects duplicate session token", () =>
  query(`insert into session (user_id, token, expires_at) values ($1,'tok-dup',now())`, [anonId]),
);

// ---- FK cascade: deleting a user removes session/account -------------------
const cascade = await query<{ id: string }>(`insert into app_user (email) values ('cascade@example.com') returning id`);
const cascadeId = cascade.rows[0].id;
await query(`insert into session (user_id, token, expires_at) values ($1,'tok-cascade',now())`, [cascadeId]);
await query(`insert into account (user_id, account_id, provider_id) values ($1,'acc-1','credential')`, [cascadeId]);
await query(`delete from app_user where id = $1`, [cascadeId]);
const orphans = await query<{ n: number }>(
  `select (select count(*)::int from session where user_id = $1) + (select count(*)::int from account where user_id = $1) as n`,
  [cascadeId],
);
check("deleting a user cascades to session and account", orphans.rows[0].n === 0);

// ---- end-to-end Better Auth signup ----------------------------------------
const auth = createAuth(db);

const res = await auth.api.signUpEmail({
  headers: await invitationHeaders(db, "auth@example.com"),
  body: { email: "auth@example.com", password: "supersecret123", name: "Test User" },
});
check(
  "Better Auth signup returns a uuid user id",
  typeof res.user.id === "string" && /^[0-9a-f-]{36}$/.test(res.user.id),
  res.user.id,
);

const authUser = await query<{ username: string | null; email_verified: boolean; display_name: string | null }>(
  `select username, email_verified, display_name from app_user where id = $1`,
  [res.user.id],
);
check(
  "signup wrote app_user row (email_verified=false, username=null)",
  authUser.rows.length === 1 && authUser.rows[0].email_verified === false && authUser.rows[0].username === null,
  JSON.stringify(authUser.rows[0]),
);

const account = await query<{ provider_id: string; password: string | null }>(
  `select provider_id, password from account where user_id = $1`,
  [res.user.id],
);
check(
  "credential account created with a password hash",
  account.rows.length === 1 && account.rows[0].provider_id === "credential" && !!account.rows[0].password,
);

const sessionRows = await query<{ id: string }>(`select id from session where user_id = $1`, [res.user.id]);
check("session created on signup", sessionRows.rows.length === 1);

await close();
console.log(out.join("\n"));
console.log(`\n${out.length - failed}/${out.length} checks passed`);
process.exit(failed ? 1 : 0);
