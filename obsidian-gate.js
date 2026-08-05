#!/usr/bin/env node
/**
 * 知识库写入门卫（PreToolUse hook）· 可分享版
 *
 * 灵感：QM 架构「门卫围着思考者」——模型不被信任，确定性代码管边界。
 * 用途：守护知识库 raw/（一手素材只读层），阻止 agent 静默篡改一手素材。
 *
 * 规则：
 *  ① raw/ 已有文件 = 阻断（exit 2，警告回显给模型，要求先获用户显式确认；
 *     确认后重试同一文件即放行，一次性 allow-token，15 分钟过期防误放）。
 *     新建 raw/ 文件 = 放行（采集素材）。
 *  ② 新建 wiki 笔记需带 #primary / #secondhand / 来源：= 提醒（不阻断）。
 *
 * 安全边界：
 *  - 失效放行：内部异常一律 exit 0（放行），绝不锁库。
 *  - 只判断不写入：不修改任何被拦截文件，唯一写盘的是 allow-token 状态文件。
 *  - 减速带不是铁墙：只守清单内的写工具，其他渠道写入拦不住。
 *
 * 配置（环境变量，或用下方 CONFIG 块直接改）：
 *   GATE_VAULTS     分号分隔的知识库根目录列表（默认 ~/Notes）
 *   GATE_STATE_DIR  allow-token 状态目录（默认 ~/.claude/gate-state）
 *   GATE_RAW_SEGMENT 只读层路径段（默认 raw）
 *
 * 退出码：0 = 放行；2 = 阻断。exit 0 的 stderr 模型不可见（Claude Code）。
 */
const fs = require("fs");
const path = require("path");
const os = require("os");

// ---- 配置（可直接改这里，或用环境变量覆盖）----
const VAULTS = (process.env.GATE_VAULTS || "~/Notes")
  .split(";").map((s) => s.trim().replace(/^~/, os.homedir())).filter(Boolean);
const STATE_DIR = process.env.GATE_STATE_DIR || path.join(os.homedir(), ".claude", "gate-state");
const RAW_SEGMENT = (process.env.GATE_RAW_SEGMENT || "raw").replace(/^\/+|\/+$/g, "");

const WRITE_TOOLS = /^(Write|Edit|NotebookEdit|mcp__obsidian__create_note|mcp__obsidian__update_note|mcp__obsidian__batch_create|mcp__obsidian__delete_note)$/;
const TOKEN_TTL_MS = 15 * 60 * 1000;

const norm = (p) => (p || "").replace(/\\/g, "/");
const inVault = (p) => VAULTS.some((v) => norm(p).toLowerCase().startsWith(norm(v).toLowerCase()));

// ---- 一次性 allow-token：阻断后用户确认，重试同一文件即消耗；15 分钟过期 ----
const ALLOW_FILE = path.join(STATE_DIR, "raw_allow.json");
function readAllowList() {
  try {
    const arr = JSON.parse(fs.readFileSync(ALLOW_FILE, "utf8") || "[]");
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}
function writeAllowList(list) {
  try { fs.mkdirSync(STATE_DIR, { recursive: true }); fs.writeFileSync(ALLOW_FILE, JSON.stringify(list, null, 2)); } catch {}
}
function hasAllowToken(file) {
  const now = Date.now();
  const list = readAllowList();
  const rest = [];
  let found = false;
  for (const e of list) {
    if (e.file === file && now - (e.at || 0) < TOKEN_TTL_MS) found = true; // 一次性：消耗
    else rest.push(e);
  }
  writeAllowList(rest);
  return found;
}
function grantAllowToken(file) {
  const now = Date.now();
  const list = readAllowList().filter((e) => e.file !== file);
  list.push({ file, at: now });
  writeAllowList(list);
}

// MCP 相对路径 → 落到所属库的绝对路径（多库时按 rel 归属选库；单库 = VAULTS[0]）
const vaultPath = (rel) => {
  const r = (rel || "").replace(/\\/g, "/");
  const v = VAULTS.find((vv) => inVault(path.join(vv, r))) || VAULTS[0];
  return path.join(v, r).replace(/\\/g, "/");
};

function resolveTargets(toolName, input) {
  const targets = [];
  if (toolName === "Write" || toolName === "Edit") {
    targets.push({ file: norm(input.file_path || ""), isEdit: toolName === "Edit" });
  } else if (toolName === "NotebookEdit") {
    targets.push({ file: norm(input.notebook_path || ""), isEdit: true });
  } else if (/^mcp__obsidian__(create_note|update_note|delete_note)$/.test(toolName)) {
    targets.push({ file: vaultPath(input.path), isEdit: toolName !== "mcp__obsidian__create_note" });
  } else if (toolName === "mcp__obsidian__batch_create") {
    for (const n of input.notes || []) {
      targets.push({ file: vaultPath(n.path), isEdit: false, content: n.content || "" });
    }
  }
  return targets;
}

let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => (input += c));
process.stdin.on("end", () => {
  try {
    const payload = JSON.parse(input || "{}");
    const toolName = payload.tool_name || "";
    const toolInput = payload.tool_input || {};

    if (!WRITE_TOOLS.test(toolName)) process.exit(0);
    const targets = resolveTargets(toolName, toolInput).filter((t) => t.file && inVault(t.file));
    if (targets.length === 0) process.exit(0);

    for (const t of targets) {
      const inRaw = new RegExp(`/(?:${RAW_SEGMENT})/`).test(t.file);
      const exists = fs.existsSync(t.file);

      if (inRaw) {
        if ((t.isEdit || exists) && !hasAllowToken(t.file)) {
          console.error(
            `\n⚠️ [门卫] 目标在 ${RAW_SEGMENT}/（一手素材只读层），正在改动已有文件：\n    ${t.file}` +
            `\n    规则：改 ${RAW_SEGMENT}/ 必须先向用户显式确认。` +
            `\n    已阻断本次写入。请先向用户确认是否允许修改该文件；用户确认后重试本操作即可放行。\n`
          );
          grantAllowToken(t.file);
          process.exit(2);
        }
        continue; // raw/ 新建 = 采集放行；raw/ 已有 + 已确认 = 放行
      }

      const isDiary = /\/日记\/|\/daily\//.test(t.file);
      const isNewWrite = !t.isEdit && !exists && /\.md$/i.test(t.file);
      if (isNewWrite && !isDiary) {
        const content = t.content !== undefined ? t.content : (toolInput.content || "");
        if (!/#primary|#secondhand|来源：/.test(content)) {
          console.error(
            `\n⚠ [门卫] 新笔记未标一手/二手：\n    ${t.file}` +
            `\n    规则：新笔记必带 #primary（日记/亲历）或 #secondhand（加工，另写 来源：[[raw/xxx]]）。\n`
          );
        }
      }
    }
    process.exit(0);
  } catch (e) {
    console.error("[门卫] hook 异常（放行）：" + e.message);
    process.exit(0);
  }
});
