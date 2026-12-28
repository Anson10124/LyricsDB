import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, cpSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

const pluginDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const dest = join(pluginDir, ".pdk", "go");
const version = "v0.64.2";

if (existsSync(join(dest, "go.mod"))) {
  process.exit(0);
}

const cloneDir = join(tmpdir(), `navidrome-pdk-${version}`);
rmSync(cloneDir, { recursive: true, force: true });

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit", shell: false });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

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

mkdirSync(join(pluginDir, ".pdk"), { recursive: true });
rmSync(dest, { recursive: true, force: true });
cpSync(join(cloneDir, "plugins", "pdk", "go"), dest, { recursive: true });
