/**
 * Production entry point: `node server/index.ts` (Node ≥ 22.18 runs TypeScript
 * natively, so no compile step is needed for the server half).
 */

import { serve } from "@hono/node-server";
import { app } from "./app.ts";

const port = Number(process.env.PORT ?? 3000);
const server = serve({ fetch: app.fetch, port, hostname: "0.0.0.0" });

console.log(`inkwell listening on http://0.0.0.0:${port}`);
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
