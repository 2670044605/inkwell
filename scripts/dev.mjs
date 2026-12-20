/**
 * Dev mode: two processes, one terminal.
 *   • API on :3000 (the same Hono app as production)
 *   • Vite on :5173, proxying /api to :3000
 */

import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const children = [];

function run(name, cmd, args, colour) {
  const p = spawn(cmd, args, { cwd: root, shell: process.platform === "win32", stdio: ["ignore", "pipe", "pipe"] });
  const prefix = `[${colour}m${name}[0m │ `;
  const pipe = (stream, out) => {
    let buf = "";
    stream.on("data", (d) => {
      buf += d.toString();
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) out.write(prefix + line + "\n");
    });
  };
  pipe(p.stdout, process.stdout);
  pipe(p.stderr, process.stderr);
  p.on("exit", (code) => {
    process.stdout.write(prefix + `exited with ${code}\n`);
    shutdown(code ?? 0);
  });
  children.push(p);
  return p;
}

function shutdown(code) {
  for (const p of children) {
    if (!p.killed) p.kill();
  }
  process.exit(code);
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

run("api", "node", ["--watch", "server/index.ts"], "36");
run("web", "npx", ["vite"], "35");

process.stdout.write("\n  dev → http://127.0.0.1:5173\n\n");
