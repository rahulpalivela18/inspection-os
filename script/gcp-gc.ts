// CLI wrapper around the GCS reconciliation sweep.
//
// Usage:
//   npm run gcp:gc                 # dry run (default) — prints what WOULD be deleted
//   npm run gcp:gc -- --apply      # actually delete orphaned objects
//   npm run gcp:gc -- --grace-hours=48
//   npm run gcp:gc -- --all-objects   # also consider non-app objects (dangerous)
//   npm run gcp:gc -- --json       # machine-readable output
//
// Env: DATABASE_URL, GCP_CREDENTIALS, GCP_PROJECT_ID, GCP_BUCKET_NAME
//      GCP_GC_KEEP_PREFIXES (comma separated)

import dotenv from "dotenv";

// Local dev stores GCP credentials in .env.local; production injects them.
dotenv.config({ path: ".env.local", quiet: true } as any);
dotenv.config({ quiet: true } as any);

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(1)} ${units[i]}`;
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const asJson = args.includes("--json");
  const allObjects = args.includes("--all-objects");
  const graceArg = args.find((a) => a.startsWith("--grace-hours="));
  const graceHours = graceArg ? Number(graceArg.split("=")[1]) : undefined;

  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL is not set.");
    process.exit(1);
  }

  const { reconcileGCPBucket } = await import("../server/gcp-gc");

  const result = await reconcileGCPBucket({
    dryRun: !apply,
    graceHours: Number.isFinite(graceHours as number) ? graceHours : undefined,
    onlyAppUploads: !allObjects,
  });

  if (asJson) {
    console.log(JSON.stringify(result, null, 2));
    process.exit(result.deleteErrors > 0 ? 1 : 0);
  }

  console.log(`\nGCS GC — bucket "${result.bucket}"`);
  console.log(`Mode: ${result.dryRun ? "DRY RUN (no deletes)" : "APPLY"}`);
  console.log(`Grace period: ${result.graceHours}h`);
  console.log("");
  console.log(`Objects in bucket:        ${result.totalObjects}`);
  console.log(`Referenced in DB:         ${result.referencedCount}`);
  console.log(`Kept (referenced):        ${result.keptReferenced}`);
  console.log(`Kept (prefix allowlist):  ${result.keptByPrefix}`);
  console.log(`Kept (within grace):      ${result.keptRecent}`);
  console.log(`Skipped (non-app object): ${result.skippedNonUpload}`);
  console.log("");
  console.log(
    `Orphans: ${result.orphanCount} object(s), ${formatBytes(result.orphanBytes)}`,
  );

  if (result.orphans.length > 0) {
    console.log("");
    for (const o of result.orphans) {
      console.log(
        `  - ${o.name}  (${formatBytes(o.sizeBytes)}, ${o.ageHours}h old)`,
      );
    }
  }

  if (!result.dryRun) {
    console.log("");
    console.log(
      `Deleted: ${result.deletedCount}, errors: ${result.deleteErrors}`,
    );
  } else if (result.orphanCount > 0) {
    console.log("");
    console.log("Re-run with --apply to delete these objects.");
  }

  process.exit(result.deleteErrors > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("GCS GC failed:", err?.message || err);
  process.exit(1);
});
