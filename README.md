# 面向多成员差异化作息的家庭分域智能家居系统

软件工程课程设计最终交付工程（五层单向依赖架构 · 同源 2D/3D 空间控制台 · 空间建图与 OOBE 初始化 · 可视化积木规则引擎 · 扫拖机器人路径规划 · 用电模拟 · 端云协同语音视觉中枢）。

## 仓库结构

遵循课程设计指导书第 7.1 节提交规范：

```text
智能家居课设/
├── frontend/                   # 展示层（Vue 3 + TypeScript + Vite）
├── backend/                    # 后端服务（Fastify 5 + Node.js 22+ 原生 TS）
│   ├── server.ts               # 服务入口与会话管理（支持 --host / --port / --db / --fresh）
│   ├── api/                    # 接口适配层（路由分发、AI Worker 通信）
│   ├── strategy/               # 策略层（F5 四季动态温控滞回、分域场景、个人边界、巡检）
│   ├── studio/                 # 策略层扩展（积木编译器、沙盒预演、并发仲裁、能源计量）
│   ├── control/                # 控制层（空间分域 RBAC、资产与墙体校验、能力门面、访客审批）
│   ├── device/                 # 设备层（Matter 风格 26 类物模型注册表、契约与模拟器）
│   └── data/                   # 数据层（SQLite WAL 仓储与内置初始户型数据）
├── sql/                        # 建表脚本（schema.sql）、初始化脚本（seed.mjs）与表结构说明
├── docs/                       # 全部正式交付文档（01–06 顺序命名）与历史归档（archive/）
├── shared/                     # 前后端共享程序图谱、绑定与能耗公式契约
├── ai_service/                 # Python 推理子服务（JEV-BGE-MLX 前置路由、HassIL、Harness）
├── assets/ / vendor/           # 3D 模型、扫描资源与 Three.js 运行库
├── tests/                      # 自动化测试（55 项 TS 单测 + 3 项 HTTP E2E）
├── tools/                      # 数据集构建、LoRA 训练与性能基准脚本
├── room.js / room.css / walk.js / manage.js / room-builder.html / device-pair.html
├── Dockerfile                  # 容器镜像构建定义（Node 22 + Python 3）
├── docker-compose.yml          # 一键容器编排（主服务 8768 + 可选 fresh  profile 8769）
├── start.sh                    # 本机一键构建并启动脚本
└── README.md
```

## 快速启动

环境要求：`Node.js >= 22.18`（内置 `node:sqlite` 与原生 TypeScript 运行），可选 `Python >= 3.11`（用于自然语言与视觉推理子服务）。

### 方式一：本机一键启动

```bash
# 完整演示数据（默认监听 http://127.0.0.1:8768）
./start.sh --port 8768

# 空白环境（用于现场从零建图与 OOBE 初始化演示）
./start.sh --port 8769 --db .local/fresh.sqlite3 --fresh
```

### 方式二：Docker Compose 启动

```bash
# 启动主演示服务（http://localhost:8768）
docker compose up --build

# 同时启动空白初始化环境（http://localhost:8769）
docker compose --profile fresh up --build
```

### 单独初始化数据库（`sql/`）

```bash
node sql/seed.mjs                                      # 初始化 .local/demo.sqlite3
node sql/seed.mjs --db .local/fresh.sqlite3 --fresh    # 初始化空白验收库
```

## 测试与检查

```bash
npm run check                  # TypeScript / Vue 静态类型检查
npm run build                  # Vite 生产构建检查
npm test                       # 55 项 TS 单测（含五层依赖架构门禁、F5 温控、E2 扫地机与安全隔离）
python3 tests/test_http_e2e.py # 3 项 HTTP 全链路端到端测试
```

## 演示口令与多标签页协作

- **家庭管理员**：`2468`（建图/墙体编辑、自定义设备类型、积木规则与能源管理、CSV/JSON 导入导出、全屋控制）
- **普通成员**：`1357`（日常控制、分域场景、语音视觉助手、审批访客单次申请）
- **临时访客**：`0000`（仅限公共区与客房，自动屏蔽私密卧室与镜头，支持自由发起单次申请）

> 每个浏览器标签页独立绑定登录身份，可同时打开多个标签页分别登录管理员与访客进行实时联动演示。

## 开源组件与参考致谢

- [Three.js](https://threejs.org/)（MIT License）——同源 2D/3D 空间渲染引擎
- [Vue 3](https://vuejs.org/)（MIT License）与 [Vite](https://vitejs.dev/)（MIT License）——前端框架与构建工具
- [Fastify](https://fastify.dev/)（MIT License）——Node.js 后端 HTTP 服务框架
- [Lucide](https://lucide.dev/)（ISC License）——界面图标库
- Apple RoomPlan 扫描样例资产用于演示多房间空间结构与室内漫游效果（位于 `assets/apple-roomplan/`），与自研 2D/3D 建图工作台（`room-builder.html`）共用同一数据模型。
