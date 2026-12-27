import { createInterface } from "node:readline/promises";
import { db } from "../lib/db";
import { manageInvitation } from "../lib/invitations";

const action = process.argv[2];
if (process.argv.length !== 3 || (action !== "issue" && action !== "revoke")) {
  console.error("Run bun run invite issue or bun run invite revoke.");
  process.exit(1);
}

const terminal = createInterface({ input: process.stdin, output: process.stderr });
try {
  const address = await terminal.question("Invited email address: ");
  const invite = await manageInvitation(db, address, action);
  if (invite) {
    console.error("Share the next line privately. Valid once until " + invite.expires.toISOString());
    console.log(invite.code);
  } else {
    console.error("No outstanding invitation remains for this address.");
  }
} catch (error) {
  // Never print database errors containing account data or connection details.
  const message = error instanceof Error ? error.message : "";
  console.error(message.startsWith("This account already exists.") || message === "Enter a deliverable email address."
    ? message : "Could not update invitations. Check the database configuration.");
  process.exitCode = 1;
} finally {
  terminal.close();
  await db.destroy();
}
