#!/usr/bin/env node
// 把笔记库里的旧扩展名（.qnote / .qingji）批量改名为 .qn。
// 默认只预览，不改动任何文件；确认无误后加 --apply 执行。
import fs from "node:fs";
import path from "node:path";

const LEGACY = [".qnote", ".qingji"];
const TARGET = ".qn";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const root = args.find((arg) => !arg.startsWith("--"));

if (!root) {
  console.error("用法：node scripts/rename-legacy-notes.mjs <笔记库路径> [--apply]");
  console.error("默认只预览，不改动文件；确认无误后加 --apply 执行。");
  process.exit(1);
}

const rootDir = path.resolve(root);
if (!fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
  console.error(`不是有效的文件夹：${rootDir}`);
  process.exit(1);
}

const plan = [];
const conflicts = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (entry.name.startsWith(".") || entry.name === "assets") continue;
      walk(full);
      continue;
    }
    if (!entry.isFile()) continue;
    const ext = LEGACY.find((item) =>
      entry.name.toLowerCase().endsWith(item),
    );
    if (!ext) continue;
    const targetName = entry.name.slice(0, -ext.length) + TARGET;
    const target = path.join(dir, targetName);
    if (fs.existsSync(target)) conflicts.push({ from: full, to: target });
    else plan.push({ from: full, to: target });
  }
}

walk(rootDir);

const relative = (file) => path.relative(rootDir, file);
console.log(`笔记库：${rootDir}`);
console.log(`可改名：${plan.length} 个；冲突跳过：${conflicts.length} 个`);
for (const item of plan) {
  console.log(`  改名  ${relative(item.from)}  →  ${path.basename(item.to)}`);
}
for (const item of conflicts) {
  console.log(
    `  跳过  ${relative(item.from)}（已存在 ${path.basename(item.to)}）`,
  );
}

if (!plan.length) process.exit(0);

if (!apply) {
  console.log("");
  console.log("这是预览。请先备份笔记库，再确认执行：");
  console.log(`  node scripts/rename-legacy-notes.mjs "${root}" --apply`);
  process.exit(0);
}

let done = 0;
for (const item of plan) {
  try {
    fs.renameSync(item.from, item.to);
    done += 1;
  } catch (e) {
    console.error(`  失败  ${relative(item.from)}：${e.message}`);
  }
}
console.log("");
console.log(`已改名 ${done} 个文件。`);
console.log("页面卡片和笔记链接仍指向旧文件名，需要重新插入。");
