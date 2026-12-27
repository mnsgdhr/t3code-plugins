#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  lstatSync,
  unlinkSync,
  realpathSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const read = (file) => readFileSync(file, "utf8");
const spec = JSON.parse(read(join(here, "manifest.json")));
const hash = (data) => createHash("sha256").update(data).digest("hex");
const guard = (ok, message) => {
  if (!ok) throw new Error(message);
};
const lockName = ".t3code-plugins.json";
const legacyLockName = ".pivot-kit.json";
const lockVersion = "0.1.8";

function active(condition, ids) {
  return (
    ids.size > 0 &&
    condition.split("|").some((group) =>
      group.split("&").every((name) => {
        const negated = name.startsWith("!");
        const id = negated ? name.slice(1) : name;
        guard(id === "*" || spec.plugins.includes(id), "Unknown condition " + name);
        return (id === "*" || ids.has(id)) !== negated;
      }),
    )
  );
}

function filterLines(text, ids) {
  let keep = true;
  return text
    .split("\n")
    .filter((line) => {
      if (!line.startsWith("// @kit ")) return keep;
      keep = active(line.slice(8), ids);
      return false;
    })
    .join("\n");
}

function render(entry, ids, original) {
  if (entry.source)
    return active(entry.when, ids) ? filterLines(read(join(here, entry.source)), ids) : null;
  const changes = entry.edits
    .flatMap((path) =>
      read(join(here, path))
        .split(/^@@ /m)
        .slice(1)
        .map((block) => {
          const end = block.indexOf("\n");
          const [offset, count, order, condition] = block.slice(0, end).split(" ");
          return {
            offset: +offset,
            count: +count,
            order: +order,
            condition,
            body: block.slice(end + 1),
          };
        }),
    )
    .filter((edit) => active(edit.condition, ids));
  if (!changes.length) return undefined;
  const lines = original().split("\n");
  let cursor = 0;
  const result = [];
  for (const edit of changes.sort((a, b) => a.offset - b.offset || a.order - b.order)) {
    guard(
      edit.offset >= cursor && edit.offset + edit.count <= lines.length,
      "Overlapping edits " + edit.order,
    );
    result.push(...lines.slice(cursor, edit.offset));
    const body = filterLines(edit.body, ids);
    if (body) result.push(...body.split("\n").slice(0, -1));
    cursor = edit.offset + edit.count;
  }
  return [...result, ...lines.slice(cursor)].join("\n");
}

function run() {
  const [command, target, ...args] = process.argv.slice(2);
  if (command === "list") return console.log(spec.plugins.join("\n"));
  guard(
    ["plan", "install", "remove", "status", "set"].includes(command) && target,
    "node kit.mjs list | plan|install|remove|set|status <source-root> [plugin ...]",
  );
  const root = realpathSync(target);
  const git = (...a) =>
    execFileSync("git", ["-C", root, ...a], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
      stdio: ["pipe", "pipe", "pipe"],
    });
  guard(realpathSync(git("rev-parse", "--show-toplevel").trim()) === root, "Point at the Git root");
  guard(!args.some((id) => !spec.plugins.includes(id)), "Unknown plugin. Run list.");
  guard(command === "status" ? !args.length : args.length, "Check plugin arguments");
  function current(file) {
    let path = root;
    for (const part of file.split("/")) {
      guard(/^[a-zA-Z0-9_.-]+$/.test(part) && ![".", "..", ".git"].includes(part), "Unsafe path");
      path = join(path, part);
      const stat = lstatSync(path, { throwIfNoEntry: false });
      if (!stat) return null;
      guard(
        path === join(root, file) ? stat.isFile() && stat.nlink === 1 : stat.isDirectory(),
        "Unsafe path " + path,
      );
    }
    return read(path);
  }
  const legacy = current(legacyLockName);
  const primary = current(lockName);
  guard(legacy === null || primary === null, "Found two plugin lock files. Check the host checkout.");
  const state = legacy === null ? lockName : legacyLockName;
  const lock = primary ?? legacy;
  const previous = lock === null ? { plugins: [], files: {} } : JSON.parse(lock);
  guard(
    lock === null ||
      (previous.base === spec.base &&
        previous.version === lockVersion &&
        previous.plugins.every((p) => spec.plugins.includes(p))),
    "Use the original kit version to remove first",
  );
  const before = new Set(previous.plugins);
  guard(
    Object.keys(previous.files).every((file) => Object.hasOwn(spec.files, file)),
    "Unexpected path in lock file",
  );
  if (!lock)
    guard(
      git("rev-parse", "HEAD").trim() === spec.base,
      "First install requires T3 Code v0.1.16. Keep your checkout and clone a separate copy.\n" +
        "首次安装需要 T3 Code v0.1.16。请保留当前项目，在空目录中执行以下命令。\n" +
        "git clone --branch v0.1.16 --depth 1 -c core.autocrlf=false -c core.longpaths=true https://github.com/pingdotgg/t3code.git host",
    );
  guard(git("merge-base", "--is-ancestor", spec.base, "HEAD") === "", "Incompatible checkout");
  const after = new Set(command === "set" ? [] : before);
  for (const id of args) command === "remove" ? after.delete(id) : after.add(id);
  guard(
    git("rev-parse", "--verify", spec.base + "^{commit}").trim() === spec.base,
    "Missing upstream v0.1.16",
  );
  const files = {};
  const writes = [];
  const conflicts = [];
  for (const [file, entry] of Object.entries(spec.files)) {
    let base;
    const original = () => (base ??= git("show", spec.base + ":" + file));
    const installed = render(entry, before, original);
    guard(
      installed == null
        ? !Object.hasOwn(previous.files, file)
        : hash(installed) === previous.files[file],
      "Kit or lock changed. Use the original release to remove: " + file,
    );
    const next = render(entry, after, original);
    if (next == null && !Object.hasOwn(previous.files, file)) continue;
    const old = current(file);
    const expected = Object.hasOwn(previous.files, file)
      ? previous.files[file]
      : entry.source
        ? null
        : hash(original());
    if ((old === null ? null : hash(old)) !== expected) conflicts.push(file);
    const value = next ?? (entry.source ? null : original());
    if (next != null) files[file] = hash(next);
    if (value !== old) writes.push({ file, old, value });
  }
  guard(
    !conflicts.length,
    "Refusing to overwrite local edits or incompatible source:\n" + conflicts.join("\n"),
  );
  const plugins = [...after].sort();
  console.log(JSON.stringify({ plugins, changes: writes.map((x) => x.file) }, null, 2));
  if (command === "plan") return;
  if (command === "status") {
    guard(!writes.length, "Kit source differs from the installed files");
    return;
  }
  const value = after.size
    ? JSON.stringify({ base: spec.base, version: lockVersion, plugins, files }, null, 2) + "\n"
    : null;
  if (value !== lock) writes.push({ file: state, old: lock, value });
  function update(file, value, old) {
    const path = join(root, file);
    guard(current(file) === old, "File changed during install: " + file);
    if (value === null) return unlinkSync(path);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, value, { flag: old === null ? "wx" : "w" });
  }
  const done = [];
  try {
    for (const edit of writes) {
      update(edit.file, edit.value, edit.old);
      done.push(edit);
    }
  } catch (error) {
    for (const edit of done.reverse()) update(edit.file, edit.old, edit.value);
    throw error;
  }
}
try {
  run();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
