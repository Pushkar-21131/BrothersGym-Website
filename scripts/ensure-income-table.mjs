import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Client } from "pg";

// Applies migration 0019 at deploy time. Production was provisioned by hand, so
// a release can arrive with the code that reads a table the database has not
// been told about yet — see the dashboard outage on 2026-12-17.
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.warn("DATABASE_URL is not set for this build; skipping the income_entries migration.");
  process.exit(0);
}

const migration = readFileSync(new URL("../drizzle/0019_income_entries.sql", import.meta.url), "utf8");
const journal = JSON.parse(readFileSync(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8"));
const entry = journal.entries.find((item) => item.tag === "0019_income_entries");
const previous = journal.entries.find((item) => item.idx === entry.idx - 1);
const expectedColumns = {
  id: "integer", branch_id: "integer", source: "text", amount: "integer",
  date: "date", created_at: "timestamp without time zone",
};

const client = new Client({ connectionString: DATABASE_URL, connectionTimeoutMillis: 15_000 });

try {
  await client.connect();
  await client.query("BEGIN");
  await client.query("SET LOCAL search_path = public");
  await client.query("SELECT pg_advisory_xact_lock(1819112027)");

  const { rows: columns } = await client.query(
    "SELECT column_name, data_type FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'income_entries'",
  );

  if (columns.length) {
    const actual = Object.fromEntries(columns.map((c) => [c.column_name, c.data_type]).sort());
    if (JSON.stringify(actual) !== JSON.stringify(Object.fromEntries(Object.entries(expectedColumns).sort()))) {
      throw new Error("Existing income_entries schema differs from migration 0019; no changes applied");
    }
    console.log("income_entries already present.");
  } else {
    await client.query(migration
      .replaceAll('CREATE TABLE "income_entries"', 'CREATE TABLE IF NOT EXISTS "income_entries"')
      // A replace string would treat the $$ dollar-quoting as $-escapes.
      .replace(
        /ALTER TABLE "income_entries" ADD CONSTRAINT "income_entries_branch_id_branches_id_fk"[\s\S]*$/,
        () => `DO $$ BEGIN
           IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'income_entries_branch_id_branches_id_fk') THEN
             ALTER TABLE "income_entries" ADD CONSTRAINT "income_entries_branch_id_branches_id_fk"
               FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;
           END IF;
         END $$;`,
      ));
    console.log("income_entries created.");
  }

  const { rows: [tracking] } = await client.query("SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS exists");
  if (tracking.exists) {
    const { rows: [latest] } = await client.query("SELECT max(created_at)::text AS latest FROM drizzle.__drizzle_migrations");
    if (Number(latest.latest) === previous.when) {
      await client.query("INSERT INTO drizzle.__drizzle_migrations (hash, created_at) VALUES ($1, $2)",
        [createHash("sha256").update(migration).digest("hex"), entry.when]);
      console.log("Registered migration 0019 in the Drizzle ledger.");
    }
  }
  await client.query("COMMIT");
} catch (error) {
  await client.query("ROLLBACK").catch(() => {});
  console.error(`income_entries migration failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
}
