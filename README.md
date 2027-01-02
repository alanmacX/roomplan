# 家庭分域智能家居系统

软件工程课程设计项目，用浏览器端 2D/3D 空间界面模拟多成员家庭的智能家居控制与自动化编排。后端使用 Node.js 22+（TypeScript + Fastify 5 + SQLite WAL），前端使用 Vue 3 + Three.js，自然语言部分通过 Python 子进程提供本地意图路由与可选的大模型接入。

## 目录结构

按课程设计指导书第 7.1 节要求整理：

```text
智能家居课设/
├── frontend/            # 前端界面（Vue 3 + TypeScript + Vite）
├── backend/             # 后端服务（Fastify 5 + 五层目录结构）
│   ├── server.ts        # 服务入口，支持 --host / --port / --db / --fresh
│   ├── api/             # 路由分发与 Python 推理进程通信
│   ├── strategy/        # 动态温控、分域场景、成员作息与巡检
│   ├── studio/          # 积木编译检查、沙盒预演、并发仲裁与用电计量
│   ├── control/         # 权限投影、设备指令、资产导入导出与访客审批
│   ├── device/          # 26 类设备模板、属性校验与设备模拟
│   └── data/            # SQLite WAL 仓储与预置户型数据
├── sql/                 # 建表语句（schema.sql）、初始化脚本（seed.mjs）与表说明
├── docs/                # 课程设计文档（01–06）及早期归档（archive/）
├── shared/              # 前后端共用的积木结构、规则绑定与能耗公式解析
├── ai_service/          # Python 语音推理进程（JEV 本地路由、HassIL、工具编排）
├── assets/ / vendor/    # 3D 样例资产与 Three.js 库文件
├── tests/               # 自动化测试（55 项 TS 测试 + 3 项 Python HTTP 测试）
├── tools/               # 样例模型处理与本地路由模型训练脚本
├── room.js / room.css / walk.js / manage.js / room-builder.html
├── Dockerfile
├── docker-compose.yml
├── start.sh
└── README.md
```

## 运行方式

需要 `Node.js >= 22.18`（自带 `node:sqlite` 和 TypeScript 运行支持）。如果需要使用语音助手，建议安装 `Python >= 3.11`。

### 本地启动

```bash
# 使用默认演示数据启动（http://127.0.0.1:8768）
./start.sh --port 8768

# 使用空白数据库启动，演示从零建图与初始化流程（http://127.0.0.1:8769）
./start.sh --port 8769 --db .local/fresh.sqlite3 --fresh
```

### Docker Compose 启动

```bash
# 启动默认演示环境（http://localhost:8768）
docker compose up --build -d

# 同时启动空白初始化环境（http://localhost:8769）
docker compose --profile fresh up --build -d
```

> 若项目所在磁盘路径包含中文字符（如在 Docker Desktop 29+ 上触发 BuildKit 路径编码报错），先执行 `DOCKER_BUILDKIT=0 docker build -t smart-home:latest .`，再运行 `docker compose up -d` 即可。

### 手动初始化数据库

```bash
node sql/seed.mjs                                      # 生成默认库 .local/demo.sqlite3
node sql/seed.mjs --db .local/fresh.sqlite3 --fresh    # 生成空白库
```

## 运行测试

```bash
npm run check                  # TypeScript / Vue 类型检查
npm run build                  # 前端生产构建
npm test                       # 55 项后端与逻辑单元测试
python3 tests/test_http_e2e.py # 3 项 HTTP 端到端测试
```

## 演示账号说明

打开首页后可直接在身份选择页点击家庭成员头像进入，访客点击「访客」卡片输入 4 位口令即可。各个浏览器标签页的会话相互独立，演示时可以同时开两个标签页分别登录成员和访客观察联动效果。

- 家庭管理员默认口令：`2468`
- 普通成员默认口令：`1357`
- 临时访客默认口令：`0000`（或由成员在「家庭管理 → 访客」中签发的 4 位临时口令）

## 开源组件说明

- [Three.js](https://threejs.org/)（MIT License）：2D/3D 空间渲染
- [Vue 3](https://vuejs.org/)（MIT License）、[Vite](https://vitejs.dev/)（MIT License）：前端框架与构建
- [Fastify](https://fastify.dev/)（MIT License）：Node.js HTTP 服务框架
- [Lucide](https://lucide.dev/)（ISC License）：界面图标
- `assets/apple-roomplan/` 下包含 Apple RoomPlan 扫描样例资产，用于演示多房间空间结构与漫游，与自建户型工具（`room-builder.html`）使用同一套数据格式。
