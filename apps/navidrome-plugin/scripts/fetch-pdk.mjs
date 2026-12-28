import { spawnSync } from "node:child_process";
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  rmSync,
  unlinkSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const pluginDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const pdkDir = join(pluginDir, ".pdk");
const dest = join(pdkDir, "go");
const lockPath = join(pdkDir, ".fetch.lock");
const version = "v0.64.2";

function pdkReady() {
  return existsSync(join(dest, "go.mod"));
}

if (pdkReady()) {
  process.exit(0);
}

mkdirSync(pdkDir, { recursive: true });

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function acquireLock() {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (pdkReady()) return null;
    try {
      return openSync(lockPath, "wx");
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      sleep(200);
    }
  }
  throw new Error("Timed out waiting for the Navidrome PDK download");
}

const lockFd = acquireLock();
if (lockFd === null || pdkReady()) {
  if (lockFd !== null) {
    closeSync(lockFd);
    unlinkSync(lockPath);
  }
  process.exit(0);
}

const cloneDir = join(
  tmpdir(),
  `navidrome-pdk-${version}-${process.pid}-${Date.now()}`,
);

function gitEnv() {
  const env = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_INDEX_FILE;
  return env;
}

function run(command, args) {
  const result = spawnSync(command, args, {
    stdio: "inherit",
    shell: false,
    env: gitEnv(),
  });
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed`);
  }
}

try {
  rmSync(cloneDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  run("git", [
    "clone",
    "--depth",
    "1",
    "--branch",
    version,
    "--filter=blob:none",
    "--sparse",
    "https://github.com/navidrome/navidrome.git",
    cloneDir,
  ]);
  run("git", ["-C", cloneDir, "sparse-checkout", "set", "plugins/pdk/go"]);

  rmSync(dest, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  cpSync(join(cloneDir, "plugins", "pdk", "go"), dest, { recursive: true });
} catch (err) {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
} finally {
  rmSync(cloneDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  closeSync(lockFd);
  try {
    unlinkSync(lockPath);
  } catch {
    // Another process may already have removed a stale lock.
  }
}
