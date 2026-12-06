import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

// Keep the existing Node entry point for loading .env.local.
// Both local and production launches serve the same Python application.
const script = fileURLToPath(new URL("./server.py", import.meta.url));
const systemPython = process.platform === "darwin" && existsSync("/usr/bin/python3")
  ? "/usr/bin/python3"
  : "python3";
const python = process.env.PYTHON || systemPython;
const child = spawn(python, [script], {
  stdio: "inherit",
  env: { ...process.env, HOST: process.env.HOST || "127.0.0.1" }
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => child.kill(signal));
}
child.once("error", error => {
  console.error(`Не удалось запустить ${python}: ${error.message}`);
  process.exitCode = 1;
});
child.once("exit", (code, signal) => {
  process.exitCode = code ?? (signal === "SIGINT" ? 130 : 143);
});
