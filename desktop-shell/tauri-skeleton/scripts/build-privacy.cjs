#!/usr/bin/env node
// Keep the build machine out of release files.
//
//   node build-privacy.cjs run <command...>   run a cargo build with path remapping
//   node build-privacy.cjs check <path...>    fail if a file names a build-machine path
//
// Rust embeds the source path of every panic location, including crates under
// ~/.cargo and the toolchain under ~/.rustup. Remapping turns those into
// "~/..." and "shadowbroker/..." so a binary never carries a home folder or
// user name. The check backs that up for everything that ships.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const repoRoot = path.resolve(__dirname, '..', '..', '..');

function existingRustFlags(env) {
  if (env.CARGO_ENCODED_RUSTFLAGS) {
    return env.CARGO_ENCODED_RUSTFLAGS.split('\x1f').filter(Boolean);
  }
  if (env.RUSTFLAGS) {
    return env.RUSTFLAGS.split(/\s+/).filter(Boolean);
  }
  return [];
}

function remapRustEnv(env = process.env, root = repoRoot, home = os.homedir()) {
  // rustc applies the last matching remap, so the repo (inside home) goes last.
  const remaps = [];
  for (const [from, to] of [
    [env.CARGO_HOME, '~/.cargo'],
    [env.RUSTUP_HOME, '~/.rustup'],
    [home, '~'],
    [root, 'shadowbroker'],
  ]) {
    if (from) remaps.push(`--remap-path-prefix=${path.resolve(from)}=${to}`);
  }
  const flags = [...existingRustFlags(env), ...remaps];
  const next = { ...env, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f') };
  delete next.RUSTFLAGS;
  return next;
}

function buildMachinePaths(extra = [], root = repoRoot, home = os.homedir()) {
  const values = new Set();
  for (const value of [home, root, ...extra]) {
    if (!value) continue;
    // Keep Windows paths as they are when checking on another OS.
    const absolute = path.isAbsolute(value) || path.win32.isAbsolute(value);
    const resolved = (absolute ? path.normalize(value) : path.resolve(value)).toLowerCase();
    if (resolved.length < 4) continue;
    values.add(resolved);
    values.add(resolved.replace(/\\/g, '/'));
    values.add(resolved.replace(/\\/g, '\\\\'));
  }
  return [...values];
}

function walkFiles(target) {
  const stat = fs.statSync(target);
  if (!stat.isDirectory()) return [target];
  const files = [];
  for (const entry of fs.readdirSync(target, { withFileTypes: true })) {
    files.push(...walkFiles(path.join(target, entry.name)));
  }
  return files;
}

function findBuildMachinePaths(targets, needles = buildMachinePaths()) {
  // Search raw bytes too (binaries), plus UTF-16 for Windows wide strings.
  const patterns = needles.flatMap((needle) => [needle, needle.split('').join('\0')]);
  const leaks = [];
  for (const target of targets) {
    for (const file of walkFiles(target)) {
      const text = fs.readFileSync(file).toString('latin1').toLowerCase();
      if (patterns.some((pattern) => text.includes(pattern))) {
        leaks.push(file);
      }
    }
  }
  return leaks;
}

function assertNoBuildMachinePaths(targets, needles) {
  const leaks = findBuildMachinePaths(targets, needles);
  if (leaks.length) {
    throw new Error(
      `Build-machine path leaked into release files:\n  ${leaks.slice(0, 20).join('\n  ')}` +
        (leaks.length > 20 ? `\n  ...and ${leaks.length - 20} more` : ''),
    );
  }
}

function main(argv) {
  const [mode, ...rest] = argv;
  if (mode === 'run' && rest.length) {
    const result = spawnSync(rest[0], rest.slice(1), {
      env: remapRustEnv(),
      stdio: 'inherit',
    });
    return result.error ? 1 : (result.status ?? 1);
  }
  if (mode === 'check' && rest.length) {
    try {
      assertNoBuildMachinePaths(rest.map((value) => path.resolve(value)));
    } catch (error) {
      console.error(error.message);
      return 1;
    }
    console.log(`No build-machine paths in ${rest.length} location(s).`);
    return 0;
  }
  console.error('Usage: build-privacy.cjs run <command...> | check <path...>');
  return 2;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = {
  assertNoBuildMachinePaths,
  buildMachinePaths,
  findBuildMachinePaths,
  remapRustEnv,
};
