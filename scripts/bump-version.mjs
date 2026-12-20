import fs from "node:fs";
import path from "node:path";

const rootDir = path.resolve(import.meta.dirname, "..");

const PROTOCOL_PATH = path.join(rootDir, "packages/protocol/src/index.ts");
const ROOT_PKG_PATH = path.join(rootDir, "package.json");
const GRADLE_PATH = path.join(rootDir, "apps/mobile/android/app/build.gradle");

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

function parseSemver(version) {
  const clean = version.trim().replace(/^v/i, "");
  const match = SEMVER_RE.exec(clean);
  if (!match) {
    throw new Error(`Invalid semver version: "${version}". Expected format X.Y.Z`);
  }
  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: Number.parseInt(match[3], 10),
  };
}

function toVersionCode(version, buildOffset = 999) {
  const { major, minor, patch } = parseSemver(version);
  if (minor >= 100 || patch >= 100) {
    throw new Error(`minor (${minor}) and patch (${patch}) must be < 100 for versionCode calculation.`);
  }
  return major * 10000000 + minor * 100000 + patch * 1000 + buildOffset;
}

function bumpSemver(current, mode) {
  if (SEMVER_RE.test(mode.replace(/^v/i, ""))) {
    return mode.replace(/^v/i, "");
  }
  const { major, minor, patch } = parseSemver(current);
  switch (mode) {
    case "major":
      return `${major + 1}.0.0`;
    case "minor":
      return `${major}.${minor + 1}.0`;
    case "patch":
    case "":
      return `${major}.${minor}.${patch + 1}`;
    default:
      throw new Error(`Unknown bump mode: "${mode}". Use patch, minor, major, or X.Y.Z`);
  }
}

const protocolSrc = fs.readFileSync(PROTOCOL_PATH, "utf8");
const currentMatch = /export const APP_VERSION = "([^"]+)";/.exec(protocolSrc);
if (!currentMatch) {
  throw new Error("Could not find APP_VERSION in packages/protocol/src/index.ts");
}

const currentVersion = currentMatch[1];
const mode = process.argv[2] ?? "patch";
const nextVersion = bumpSemver(currentVersion, mode);
const nextVersionCode = toVersionCode(nextVersion);

// 1. packages/protocol/src/index.ts
const updatedProtocol = protocolSrc.replace(
  /export const APP_VERSION = "[^"]+";/,
  `export const APP_VERSION = "${nextVersion}";`
);
fs.writeFileSync(PROTOCOL_PATH, updatedProtocol, "utf8");

// 2. root package.json
const rootPkg = JSON.parse(fs.readFileSync(ROOT_PKG_PATH, "utf8"));
rootPkg.version = nextVersion;
fs.writeFileSync(ROOT_PKG_PATH, JSON.stringify(rootPkg, null, 2) + "\n", "utf8");

// 3. apps/mobile/android/app/build.gradle
const gradleSrc = fs.readFileSync(GRADLE_PATH, "utf8");
let updatedGradle = gradleSrc.replace(
  /def appVersionCode = project\.hasProperty\('appVersionCode'\) \? project\.property\('appVersionCode'\)\.toInteger\(\) : \d+/,
  `def appVersionCode = project.hasProperty('appVersionCode') ? project.property('appVersionCode').toInteger() : ${nextVersionCode}`
);
updatedGradle = updatedGradle.replace(
  /def appVersionName = project\.hasProperty\('appVersionName'\) \? project\.property\('appVersionName'\)\.toString\(\) : "[^"]+"/,
  `def appVersionName = project.hasProperty('appVersionName') ? project.property('appVersionName').toString() : "${nextVersion}"`
);
if (updatedGradle === gradleSrc) {
  throw new Error("Could not update appVersionCode / appVersionName defaults in build.gradle");
}
fs.writeFileSync(GRADLE_PATH, updatedGradle, "utf8");

process.stdout.write(
  `Bumped LDR Room version: ${currentVersion} -> ${nextVersion} (versionCode ${nextVersionCode})\n` +
    `Next step to publish update popup:\n` +
    `  git add packages/protocol/src/index.ts package.json apps/mobile/android/app/build.gradle\n` +
    `  git commit -m "chore(release): bump version to v${nextVersion}"\n` +
    `  git tag v${nextVersion}\n` +
    `  git push origin main; git push origin v${nextVersion}\n`
);
