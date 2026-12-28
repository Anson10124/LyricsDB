import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateRawSync } from "node:zlib";

const pluginDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const distDir = join(pluginDir, "dist");
const wasmPath = join(pluginDir, "plugin.wasm");
const ndpPath = join(distDir, "lyricsdb.ndp");

function run(command, args, extraEnv = {}) {
  const result = spawnSync(command, args, {
    cwd: pluginDir,
    stdio: "inherit",
    env: { ...process.env, ...extraEnv },
    shell: process.platform === "win32",
  });
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function has(command) {
  const probe = spawnSync(command, ["version"], {
    stdio: "ignore",
    shell: process.platform === "win32",
  });
  return probe.status === 0;
}

function tryRun(command, args, extraEnv = {}) {
  const result = spawnSync(command, args, {
    cwd: pluginDir,
    stdio: "inherit",
    env: { ...process.env, ...extraEnv },
    shell: process.platform === "win32",
  });
  return result.status === 0;
}

run("node", [join(pluginDir, "scripts", "fetch-pdk.mjs")]);

const tinygoArgs = ["build", "-o", "plugin.wasm", "-target", "wasip1", "-buildmode=c-shared", "."];
let built = false;
if (has("tinygo")) {
  built = tryRun("tinygo", tinygoArgs);
}
if (!built && has("docker")) {
  built = tryRun("docker", [
    "run",
    "--rm",
    "-v",
    `${pluginDir}:/src`,
    "-w",
    "/src",
    "tinygo/tinygo:0.45.0",
    "tinygo",
    ...tinygoArgs,
  ]);
}
if (!built) {
  run("go", ["build", "-buildmode=c-shared", "-o", "plugin.wasm", "."], {
    GOOS: "wasip1",
    GOARCH: "wasm",
  });
}

if (!existsSync(wasmPath)) {
  console.error("plugin.wasm was not produced");
  process.exit(1);
}

mkdirSync(distDir, { recursive: true });
rmSync(ndpPath, { force: true });
writeFileSync(
  ndpPath,
  zipFiles([
    { name: "manifest.json", data: readFileSync(join(pluginDir, "manifest.json")) },
    { name: "plugin.wasm", data: readFileSync(wasmPath) },
  ]),
);
copyFileSync(wasmPath, join(distDir, "plugin.wasm"));
console.log(`Wrote ${ndpPath}`);

function zipFiles(files) {
  const chunks = [];
  const centrals = [];
  let offset = 0;

  for (const file of files) {
    const compressed = deflateRawSync(file.data);
    const name = Buffer.from(file.name);
    const crc = crc32(file.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, name, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(file.data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + compressed.length;
  }

  const centralSize = centrals.reduce((sum, chunk) => sum + chunk.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...chunks, ...centrals, end]);
}

function crc32(buf) {
  let crc = ~0;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return ~crc >>> 0;
}
