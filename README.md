# obsidian-gate · 知识库写入门卫（Claude Code PreToolUse hook）

给 AI 知识库加一道「门」：阻止 Claude Code 静默篡改 `raw/`（一手素材只读层）。
灵感来自 QM 架构（[yc-software/qm](https://github.com/yc-software/qm)）的「门卫围着思考者」——
**模型不被信任，用确定性代码管边界。**

> ⚠️ 作者自用的轻量方案，**轻量验证、非严谨测试**。用前自己在测试环境跑一遍，详见文末「边界与免责」。

## 它解决什么问题

用 AI 维护个人知识库时，`raw/`（网页、对话、访谈原文等一手素材）会被 AI「顺手」改动，
破坏一手性——而二手笔记全都溯源到 raw/，源头一改，下游全塌。

本 hook 在 AI 每次写入前插一道确定性门卫：

| 操作 | 行为 |
|---|---|
| 改 `raw/` **已有文件** | 🔴 阻断（exit 2），警告怼到 AI 脸上，提示先问用户 |
| 用户确认后重试**同一文件** | 🟢 放行（一次性 allow-token，15 分钟过期） |
| 新建 `raw/` 文件 | 🟢 放行（采集一手素材） |
| 非 raw/ 写入 | 🟢 放行 |
| 新建 wiki 笔记未标 `#primary / #secondhand / 来源：` | 🟡 提醒（不阻断） |

## 使用截图

AI 想改 `raw/` 已有文件，被门卫当场挡下：

![门卫拦截](./docs/screenshots/block.png)

用户确认后重试同一文件，一次性放行：

![一次性放行](./docs/screenshots/allow.png)

> 截图放进 `docs/screenshots/` 目录即可（我用的是终端里 Claude 报出的阻断警告）。

## 安装

1. 把 `obsidian-gate.js` 放到任意位置（如 `~/.claude/hooks/obsidian-gate.js`）。
2. 在 `.claude/settings.json` 的 `hooks.PreToolUse` 挂载（示例见 `settings.example.json`）。
3. 配置环境变量（或直接改脚本顶部「配置」块）。

挂载片段：

```json
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Write|Edit|NotebookEdit|mcp__obsidian__create_note|mcp__obsidian__update_note|mcp__obsidian__batch_create|mcp__obsidian__delete_note",
        "hooks": [
          { "type": "command", "command": "node \"C:\\path\\to\\obsidian-gate.js\"" }
        ]
      }
    ]
  }
}
```

## 配置（环境变量）

| 变量 | 作用 | 默认 |
|---|---|---|
| `GATE_VAULTS` | 知识库根目录，多个用 `;` 分隔 | `~/Notes` |
| `GATE_STATE_DIR` | allow-token 状态目录 | `~/.claude/gate-state` |
| `GATE_RAW_SEGMENT` | 只读层路径段 | `raw` |

`settings.json` 的 `env` 字段里设变量，hook 子进程自动继承。

## 设计要点

* **一次性 allow-token**：被拦后 AI 停下问你；你说「改吧」，它重试同一文件，token 当场消耗。
  15 分钟过期——防止你随手确认一次，AI 回头把整个 raw/ 全改一遍。
* **失效放行**：hook 内部任何异常都 `exit 0`（放行），宁可漏拦也不锁库。
* **只判断不写入**：hook 不碰知识库任何文件，只放行或拦截。
* **多库归属**：MCP 相对路径按 `rel` 归属自动选库，单库场景即第一个库。

## 验证方法（用前自己跑）

手动喂 stdin payload 给脚本，核对退出码：

```bash
# 例：改 raw/ 已有文件 → 期望 exit 2
echo '{"tool_name":"Edit","tool_input":{"file_path":"<vault>/raw/<存在文件>"}}' | node obsidian-gate.js
echo $?
```

标准 5 用例（详见 `BUILD-PROMPT.md` 交付物 3）：
`改 raw 已有 = 拦` · `新建 raw = 放` · `改 wiki = 放` · `新 wiki 无标记 = 提醒` · `mcp update raw = 拦`。

## 边界与免责

1. **减速带，不是铁墙**：只守列出的 7 个写工具。手动改文件、跑脚本、走其他渠道写 raw/，拦不住。
2. **失效方向是「放行」**：最坏情况是漏拦一次写入，**永远不会把你的库锁死**。
3. **只判断不写入**：它自己的 bug 不会改坏数据；后果最多是漏拦（可能丢一次数据）或误拦（合法写入被挡，烦人不破坏）。
4. **轻量验证，非严谨测试**：仅个人场景 + 回归用例，未做模糊/压力/跨平台测试。用前自己在测试环境跑一遍。
5. **不替代备份**：raw/ 一手素材建议 git / 云同步 / 定期备份兜底，hook 只是纵深防御的一层。
6. **风险自负**：MIT 许可，AS-IS 无担保，作者不对数据损失或任何后果负责。

## 支持

如果这个 hook 对你有用，欢迎点个 ⭐ Star —— 这是我继续分享这类小工具最大的动力。

## 许可

MIT License，详见 `LICENSE`。
