import { assertPrismaCommandSafe } from "./scripts/prisma-migration-gate.mjs";
import { defineConfig } from "prisma/config";

// Prisma loads this config for direct CLI invocation too, so database-targeting
// commands are rejected before Prisma can connect unless explicit staging gates pass.
assertPrismaCommandSafe(process.argv, process.env);

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    // Deliberately process-only: no dotenv/config or implicit .env fallback.
    url: process.env["DATABASE_URL"],
  },
});
