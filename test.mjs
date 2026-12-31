import { execFileSync } from "node:child_process";
import { strict as assert } from "node:assert";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const root = fileURLToPath(new URL(".", import.meta.url));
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
      "v0.1.16",
      "https://github.com/pingdotgg/t3code.git",
      ".",
    );
  }
  clean();
  for (const [language, suffix] of [["en", ""], ["zh-CN", ".zh-CN"]]) {
    const home = "README" + suffix + ".md";
    const gallery = "docs/gallery" + suffix + ".md";
    for (const page of [home, gallery, ...ids.map((id) => "plugins/" + id + "/" + home)]) {
      const source = readFileSync(join(root, page), "utf8");
      if (page.startsWith("plugins/")) {
        const id = page.split("/")[1];
        const kitFromParent = "node t3code-plugins/kit.mjs";
        assert.deepEqual(
          source.match(/^node .*kit\.mjs .+$/gm),
          [
            `${kitFromParent} plan host ${id}`,
            `${kitFromParent} install host ${id}`,
            `${kitFromParent} status host`,
            `${kitFromParent} remove host ${id}`,
          ],
          page,
        );
      }
      const images = [...source.matchAll(/images\/([a-zA-Z0-9./-]+\.(?:png|gif|svg))/g)];
      if (page === home || page === gallery) {
        assert.equal(images.filter(([, name]) => name.endsWith(".gif")).length, 6);
        assert.equal(images.filter(([, name]) => name.endsWith(".png")).length, page === home ? 6 : 10);
        for (const ext of ["gif", "png"]) {
          assert(images.some(([, name]) => name === language + "/cleanup-hub." + ext), page);
        }
      }
      for (const [, name] of images) {
        assert(name.startsWith(language + "/"), page + " uses " + name);
        assert(existsSync(join(root, "docs/images", name)), name);
      }
    }
  }
  assert.throws(() => run("install", "unknown"));
  assert.throws(() => run("install"));
  assert.deepEqual(run("status"), { plugins: [], changes: [] });
  const catalog = "apps/web/src/i18n/translations/zh.json";
  const translations = () => JSON.parse(readFileSync(join(dir, catalog), "utf8"));
  const upstream = translations();
  const combined = { ...upstream };
  for (const id of ids) {
    const plan = run("plan", id);
    assert.deepEqual(plan.plugins, [id]);
    assert(plan.changes.length > 1);
    clean();
    assert.deepEqual(run("install", id), plan);
    const installed = translations();
    for (const [key, value] of Object.entries(installed)) {
      if (key in combined) assert.deepEqual(value, combined[key], key);
      else combined[key] = value;
    }
    if (id === "group-chat") assert(Object.values(installed).includes("快速推演"));
    if (id === "smart-router") assert(Object.values(installed).includes("智能路由 · 自动分档"));
    if (id === "smart-router") {
      const components = join(dir, "apps/web/src/components/settings");
      const editor = readFileSync(join(components, "ProviderInstanceCard.tsx"), "utf8");
      assert.match(editor, /: runtime \? \(/, "Smart Router needs a runtime slot without provider-panel");
      assert.match(editor, /gt`Smart Router`/);
    }
    const files = plan.changes.join("\n");
    if (id !== "desktop-mcp") assert(!files.includes("mcp/toolkits/computer"));
    if (id !== "bot") assert(!files.includes("PivotAssistantExecutor.ts"));
    if (id !== "memory" && id !== "cleanup-hub") assert(!files.includes("PivotMemoryExtractorReactor.ts"));
    if (id !== "group-chat") assert(!files.includes("PivotGroupChatRunner.ts"));
    for (const file of plan.changes)
      assert(!readFileSync(join(dir, file), "utf8").includes("// @kit "), file);
    assert.deepEqual(run("status"), { plugins: [id], changes: [] });
    run("remove", id);
    clean();
    console.log("OK", id);
  }
  const cleanup = "apps/server/src/pivot/PivotArtifactCleanupService.ts";
  const reactor = "apps/server/src/pivot/PivotMemoryExtractorReactor.ts";
  run("install", "memory", "cleanup-hub");
  assert.match(readFileSync(join(dir, reactor), "utf8"), /recordLiveRunArtifacts/);
  run("remove", "memory");
  assert(existsSync(join(dir, cleanup)));
  assert.doesNotMatch(readFileSync(join(dir, reactor), "utf8"), /PivotMemorySkillService/);
  run("install", "memory");
  run("remove", "cleanup-hub");
  assert(!existsSync(join(dir, cleanup)));
  assert.doesNotMatch(readFileSync(join(dir, reactor), "utf8"), /recordLiveRunArtifacts/);
  run("remove", "memory");
  clean();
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
  assert.deepEqual(translations(), combined);
  assert.deepEqual(run("install", ...ids).changes, []);
  git("diff", "--check");
  run("remove", ...ids);
  assert.deepEqual(run("status"), { plugins: [], changes: [] });
  clean();
  console.log("OK composition, conflicts and complete removal");
  const other = join(dir, "other-host");
  git("init", "-q", other);
  git("-C", other, "-c", "user.name=Test", "-c", "user.email=test@example.invalid",
    "commit", "--no-gpg-sign", "--allow-empty", "-q", "-m", "unrelated root");
  assert.throws(() => invoke("install", other, "sidebar"), (error) => {
    assert.match(error.stderr, /First install requires T3 Code v0\.1\.16/);
    assert.match(error.stderr, /首次安装需要/);
    assert.match(error.stderr, /git clone --branch v0\.1\.16/);
    return true;
  });
  assert.equal(git("-C", other, "status", "--porcelain"), "");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
