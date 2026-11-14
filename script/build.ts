import { build as esbuild } from "esbuild";
import { build as viteBuild } from "vite";
import { copyFile, rm, readFile } from "fs/promises";

// server deps to bundle to reduce openat(2) syscalls
// which helps cold start times
const allowlist = [
  "@google/generative-ai",
  "axios",
  "connect-pg-simple",
  "cors",
  "date-fns",
  "drizzle-orm",
  "drizzle-zod",
  "express",
  "express-rate-limit",
  "express-session",
  "jsonwebtoken",
  "memorystore",
  "multer",
  "nanoid",
  "nodemailer",
  "openai",
  "passport",
  "passport-local",
  "pg",
  "stripe",
  "uuid",
  "ws",
  "xlsx",
  "zod",
  "zod-validation-error",
];

async function buildAll() {
  await rm("dist", { recursive: true, force: true });

  console.log("building client...");
  await viteBuild();

  console.log("building server...");
  const pkg = JSON.parse(await readFile("package.json", "utf-8"));
  const allDeps = [
    ...Object.keys(pkg.dependencies || {}),
    ...Object.keys(pkg.devDependencies || {}),
  ];
  const externals = allDeps.filter((dep) => !allowlist.includes(dep));

  await esbuild({
    entryPoints: ["server/index.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/index.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: true,
    external: externals,
    logLevel: "info",
  });

  // Standalone GCS garbage-collection binary, run by a Railway cron service
  // (`node dist/gc.cjs --apply`). Kept out of the web bundle so the scheduler
  // can run it on demand without touching the running server.
  console.log("building gc...");
  await esbuild({
    entryPoints: ["script/gcp-gc.ts"],
    platform: "node",
    bundle: true,
    format: "cjs",
    outfile: "dist/gc.cjs",
    define: {
      "process.env.NODE_ENV": '"production"',
    },
    minify: true,
    external: externals,
    logLevel: "info",
  });

  // connect-pg-simple is bundled (in the allowlist) but reads its schema SQL
  // relative to its own module at runtime. Copy the file next to the bundle so
  // the session store can create its table without an ENOENT.
  await copyFile("node_modules/connect-pg-simple/table.sql", "dist/table.sql");
}

buildAll().catch((err) => {
  console.error(err);
  process.exit(1);
});
