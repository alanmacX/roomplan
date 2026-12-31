# 智能家居系统演示工程（`demo/`）

前后端分离工程：展示层采用 `Vue 3 + TypeScript + Vite + Three.js`，后端服务采用 `Node.js (TypeScript) + Fastify + SQLite WAL`，自然语言与视觉推理通过常驻 Python 子进程 `ai_service/worker.py` 接入。

## 启动与验证

```bash
# 一键安装依赖（首次）、构建前端并启动服务
./start.sh --port 8768

# 类型检查
npm run check

# 46 项 TypeScript 单元测试（含五层依赖静态检查与 F5 动态温控测试）
npm test

# 3 项 HTTP 全链路端到端测试（Cookie 鉴权、访客隔离、配对与高风险二次确认）
python3 tests/test_http_e2e.py
```

访问地址：[http://127.0.0.1:8768/](http://127.0.0.1:8768/)，内置 4 套户型：
- `house`：Apple RoomPlan 11 房间 129 设备演示户型
- `apartment`：多代际三室两厅 6 房间 28 设备户型
- `apple`：单客厅样例户型（14 设备）
- `custom`：空白自建户型（支持现场即兴画墙、拖放布设与批量导入）

## 严格五层单向依赖

`展示层 (frontend/ & room.js) → 策略层 (backend/strategy/ & backend/studio/) → 控制层 (backend/control/) → 设备层 (backend/device/)`，数据层 (`backend/data/`) 由各层通过接口访问。

依赖方向由 `tests/architecture_and_f5.test.ts` 自动扫描全部 `backend/**/*.ts` 文件强制校验，禁止反向依赖与跨层直接导入。

## 开源资产与许可说明

- [Apple RoomPlan 多房间扫描样例](https://developer.apple.com/documentation/roomplan/merging-multiple-scans-into-a-single-structure)（详见 `assets/apple-roomplan/LICENSE.txt`）
- [Three.js](https://threejs.org/)（MIT 协议，详见 `vendor/THREE-LICENSE.txt`）
- [Poly Haven Lightbulb LED](https://polyhaven.com/a/lightbulb_led)（CC0 协议，详见 `assets/led-bulb/SOURCE.md`）
