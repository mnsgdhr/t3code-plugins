// Optional local check. Only the user can open and submit the public draft.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const [host, ...used] = process.argv.slice(2);
if (!host || process.env.CI || process.env.NODE_ENV === "test") {
  console.error("Run manually: node usage.mjs <host> [plugin IDs used for real work]");
  process.exit(1);
}
const kit = fileURLToPath(new URL("./kit.mjs", import.meta.url));
const { plugins } = JSON.parse(execFileSync(process.execPath, [kit, "status", host], {
  encoding: "utf8",
}));
if (!plugins.length || used.some(id => !plugins.includes(id))) {
  console.error("Only installed plugins can be reported. / 只能反馈已安装的插件。");
  process.exit(1);
}
const url = new URL("https://github.com/mnsgdhr/t3code-plugins/issues/new");
url.searchParams.set("title", "[Usage] Plugin feedback");
url.searchParams.set("body", [
  "### Installed / 已安装", ...plugins.map(id => "- [x] " + id),
  "### Used / 实际使用", ...plugins.map(id => "- [" + (used.includes(id) ? "x" : " ") + "] " + id),
  "### Confirmation / 确认", "- [ ] Personal use / 非开发测试",
].join("\n"));
console.log("Installed / 已安装", plugins.join(", "));
console.log("Used / 实际使用", used.join(", "));
console.log("Nothing sent. Submit only for personal use. Your account and choices will be public.");
console.log("尚未发送。仅供真实用户自愿提交。账号和勾选内容将公开。");
console.log("For a real install, change the final [ ] to [x] in the draft before submitting.");
console.log("如为真实安装，请在提交前将草稿最后一项的 [ ] 改为 [x]。");
console.log(url.href);
