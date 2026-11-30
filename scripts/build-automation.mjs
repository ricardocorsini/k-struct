import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import { mkdir, copyFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../", import.meta.url));
await mkdir(join(root, "dist-automation"), { recursive: true });
for (const [input, output] of [
  ["api.ts", "api.mjs"],
  ["cli.ts", "kstruct.mjs"],
])
  await build({
    entryPoints: [join(root, "src/automation", input)],
    outfile: join(root, "dist-automation", output),
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
    sourcemap: true,
  });
const compiled = spawnSync(
  "cargo",
  [
    "build",
    "--locked",
    "--release",
    "--manifest-path",
    "crates/solver-runner/Cargo.toml",
    "--bin",
    "kstruct-runner",
  ],
  { cwd: root, stdio: "inherit", shell: false },
);
if (compiled.error) throw compiled.error;
if (compiled.status !== 0) process.exit(compiled.status ?? 1);
const binary =
  process.platform === "win32" ? "kstruct-runner.exe" : "kstruct-runner";
const target = process.env.CARGO_TARGET_DIR
  ? resolve(root, process.env.CARGO_TARGET_DIR)
  : join(root, "crates/solver-runner/target");
await copyFile(
  join(target, "release", binary),
  join(root, "dist-automation", binary),
);
console.log(
  "Automação compilada em dist-automation. Configure OOFEM_BIN ou --solver.",
);
