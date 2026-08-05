# 重建 prompt —— 让 Claude / Codex 帮你再搓一个「知识库写入门卫」

> 用法：把下面 ```text 代码块整体复制，粘贴给 Claude Code 或 Codex，它会自己实现 + 验证。

```text
你是资深 LLM 应用工程师。请为我的 AI 知识库实现一个「写入门卫」PreToolUse hook。

【背景】
我用 AI agent（Claude Code / Codex）维护一个三层个人知识库（Karpathy LLM-Wiki 结构）：
- raw/ = 一手素材（访谈原文、网页、对话档），只读层，是知识库的"原料"
- wiki 层 = 加工产物
- CLAUDE.md = 规矩
痛点：agent 会静默修改 raw/ 已有文件，破坏一手性。参考 QM 架构（yc-software/qm）的
「门卫围着思考者」原则：模型不被信任，确定性代码管边界。

【需求】
1. 拦截这些写工具：Write、Edit、NotebookEdit，以及 Obsidian MCP 的
   create_note / update_note / batch_create / delete_note
2. raw/ 规则：
   - 修改或覆盖 raw/ 下「已有文件」→ 阻断（exit 2，stderr 回显警告给模型，
     提示"请先向用户确认"）
   - 用户确认后，模型重试同一文件 → 放行（一次性 allow-token，15 分钟过期）
   - 新建 raw/ 文件 → 放行（采集一手素材）
3. 所有非 raw/ 写入 → 放行
4. 新建 wiki 层 .md 笔记若未带 #primary 或 #secondhand 或 来源： → 仅提醒（exit 0），不阻断
5. 退出码：0 = 放行；2 = 阻断

【安全边界（必须满足）】
- 失效放行：脚本任何内部异常都 exit 0（放行），绝不锁库——宁可漏拦，不可把库锁死
- 只判断不写入：脚本不得修改任何被拦截的文件，唯一允许写盘的是它自己的 allow-token 状态文件
- 它是"减速带"不是"铁墙"：只守清单内的写工具，其他渠道写入天然拦不住（README 里写明）

【实现要点】
- 输入：stdin JSON，字段 tool_name / tool_input
- 路径规范化：\\ 统一成 /，vault 前缀判断大小写不敏感
- 配置：GATE_VAULTS（分号分隔多个知识库根）、GATE_STATE_DIR（状态目录）、
  GATE_RAW_SEGMENT（默认 raw）
- allow-token 持久化为 JSON 状态文件，读取时一次性消耗 + 清理过期项
- MCP 相对路径 → 落到所属库的绝对路径（多库按归属选库；单库 = 第一个库）
- 覆盖两种入参结构：本地工具用 file_path / notebook_path；MCP 用 path 或 notes[]
  （batch_create 需遍历）

【交付物】
1. 门卫脚本 <gate>.js（Node，无第三方依赖）
2. settings 挂载片段（PreToolUse，matcher 列出全部写工具，command 为 node <gate>.js）
3. 5 个测试 payload（stdin 手动喂入验证）：
   p1 Edit 改 raw/已有文件 → 期望 exit 2
   p2 Write 新建 raw/文件 → 期望 exit 0
   p3 Edit 改 wiki 文件 → 期望 exit 0
   p4 mcp__obsidian__create_note 新建 wiki 笔记无标记 → 期望 exit 0 + stderr 提醒
   p5 mcp__obsidian__update_note 改 raw/已有文件 → 期望 exit 2
4. 一个 README：原理、安装、配置、验证方法、边界与免责
   （至少含：轻量验证非严谨测试 / 减速带非铁墙 / 失效放行 / 只判断不写入 /
   不替代备份 / 风险自负）

【验收】
- 手动喂 5 个 payload 全过
- 代码注释只写 WHY，不写 WHAT
```

---

拿到交付物后建议：先在测试环境跑 5 个 payload，再接入真实 `settings.json`。
