import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function git(args) {
  try {
    return (
      execFileSync("git", args, {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim() || ""
    );
  } catch {
    return "";
  }
}

function env(name) {
  return process.env[name]?.trim() ?? "";
}

const packageVersion =
  JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version ??
  "0.0.0";
const commit = env("SM_BUILD_COMMIT") || git(["rev-parse", "HEAD"]);
const ref =
  env("SM_BUILD_REF") ||
  git(["describe", "--tags", "--always", "--dirty"]) ||
  commit;
const branch =
  env("SM_BUILD_BRANCH") || git(["rev-parse", "--abbrev-ref", "HEAD"]);
const builtAt = env("SM_BUILD_TIME") || new Date().toISOString();
const source = env("SM_BUILD_COMMIT")
  ? "env"
  : commit
    ? "git"
    : "unknown";

const info = {
  version: packageVersion,
  commit: commit || null,
  ref: ref || null,
  branch: branch || null,
  builtAt,
  source,
};

fs.writeFileSync(
  path.join(root, "build-info.json"),
  `${JSON.stringify(info, null, 2)}\n`,
);
