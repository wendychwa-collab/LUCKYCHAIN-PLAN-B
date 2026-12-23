import { resolve } from "node:path";
import { createAdminAuthPostgresStore } from "../src/admin-auth-postgres-store.mjs";

const source = resolve(process.env.PLANB_ADMIN_AUTH_FILE || process.argv[2] || "./data/admin-auth.json");
const store = createAdminAuthPostgresStore();
try {
  const result = await store.importLegacyJson(source);
  process.stdout.write(JSON.stringify(result) + "\\n");
} finally {
  await store.close();
}
