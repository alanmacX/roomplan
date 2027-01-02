# 数据库脚本与初始化数据 (`sql/`)

系统使用 SQLite（WAL 模式，`PRAGMA journal_mode=WAL`）作为嵌入式持久化存储，建表脚本直接由运行时仓储 [repository.ts](../backend/data/repository.ts) 加载，确保文档与线上结构单一来源。

## 文件说明

| 文件 | 用途 |
| :--- | :--- |
| [schema.sql](./schema.sql) | 全部业务表建表语句与索引定义（`plans`、`device_types`、`scenes`、`automations`、`events`、`settings`、`studio`、`usage_daily`） |
| [seed.mjs](./seed.mjs) | 独立初始化脚本：基于 `schema.sql` 建表并写入演示数据或空白环境 |

## 主要数据表

- **`plans`**：户型方案整体快照 JSON（房间多边形、墙体、门窗、家具与设备实例坐标/状态）。
- **`device_types`**：配置驱动的设备类型与能力元数据模板（对应“类型—能力—状态”三层模型）。
- **`scenes`**：场景定义与分域动作集。
- **`automations`**：自动化规则定义与触发条件。
- **`events`**：设备控制、场景切换、自动化仲裁与告警日志（带 `plan, device, id` 复合索引）。
- **`settings`**：系统配置与会话持久化键值表。
- **`studio`**：可视化积木工作区状态、编译配置与运行变量。
- **`usage_daily`**：按日/设备/房间聚合的电量与能耗统计。

## 常用命令

```bash
# 初始化完整演示数据库（默认写入 .local/demo.sqlite3）
node sql/seed.mjs

# 初始化空白验收数据库（无预置设备与成员，用于从零建图演示）
node sql/seed.mjs --db .local/fresh.sqlite3 --fresh
```

> 演示数据库文件 `.local/*.sqlite3` 与本地密钥 `.local/.env` 均已加入 `.gitignore`，不会提交至 Git 仓库。
