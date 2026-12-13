import { execFileSync } from "node:child_process";
import { strict as assert } from "node:assert";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const dir = mkdtempSync(join(tmpdir(), "t3code-plugins-"));
const kit = fileURLToPath(new URL("./kit.mjs", import.meta.url));
const invoke = (...args) =>
  execFileSync(process.execPath, [kit, ...args], { encoding: "utf8", stdio: "pipe" });
const ids = invoke("list").trim().split("\n");
const git = (...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" });
const run = (cmd, ...names) => JSON.parse(invoke(cmd, dir, ...names));
const clean = () => assert.equal(git("status", "--porcelain"), "");
try {
  if (process.env.KIT_BASE) {
    git("clone", "-q", "--no-local", process.env.KIT_BASE, ".");
  } else {
    git(
      "clone",
      "-q",
      "--depth",
      "1",
      "--branch",
      "v0.1.14",
      "https://github.com/pingdotgg/t3code.git",
      ".",
    );
  }
  clean();
  assert.throws(() => run("install", "unknown"));
  assert.throws(() => run("install"));
  for (const id of ids) {
    const plan = run("plan", id);
    assert.deepEqual(plan.plugins, [id]);
    assert(plan.changes.length > 1);
    clean();
    assert.deepEqual(run("install", id), plan);
    const files = plan.changes.join("\n");
    if (id !== "desktop-mcp") assert(!files.includes("mcp/toolkits/computer"));
    if (id !== "bot") assert(!files.includes("PivotAssistantExecutor.ts"));
    if (id !== "memory") assert(!files.includes("PivotMemoryExtractorReactor.ts"));
    if (id !== "group-chat") assert(!files.includes("PivotGroupChatRunner.ts"));
    for (const file of plan.changes)
      assert(!readFileSync(join(dir, file), "utf8").includes("// @kit "), file);
    assert.deepEqual(run("status").changes, []);
    run("remove", id);
    clean();
    console.log("OK", id);
  }
  run("install", "group-chat");
  const lock = join(dir, ".t3code-plugins.json");
  const legacyLock = join(dir, ".pivot-kit.json");
  renameSync(lock, legacyLock);
  assert.deepEqual(run("status").plugins, ["group-chat"]);
  writeFileSync(lock, readFileSync(legacyLock));
  assert.throws(() => run("remove", "group-chat"), /two plugin lock files/);
  rmSync(lock);
  const target = join(dir, "apps/web/src/components/ChatView.tsx");
  const old = readFileSync(target);
  writeFileSync(target, "local edit");
  assert.throws(() => run("install", "bot"), /Refusing to overwrite/);
  assert(!existsSync(join(dir, "apps/server/src/pivot/PivotAssistantExecutor.ts")));
  assert.equal(readFileSync(target, "utf8"), "local edit");
  writeFileSync(target, old);
  run("install", "bot", "devlog");
  assert(existsSync(legacyLock) && !existsSync(lock));
  run("remove", "bot");
  assert.deepEqual(run("status").plugins, ["devlog", "group-chat"]);
  run("set", ...ids);
  assert.deepEqual(run("install", ...ids).changes, []);
  git("diff", "--check");
  run("remove", ...ids);
  clean();
  console.log("OK composition, conflicts and complete removal");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
