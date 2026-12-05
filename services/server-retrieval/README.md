# 独立服务端检索

实现日期：2026-12-04。正式页面通过腾讯云同域 API 接入，后端仅监听 `127.0.0.1:8092`，由 Caddy 反向代理。步骤四冻结规则见项目根目录 `AGENTS.md`。

## 组成

- `server.mjs`：Node HTTP 接口、参数校验、版本校验、有界队列、限流和取消排队。
- `engine.mjs`：只读验证现有资源 SHA-256，复用原 `prepareQuery` / `rank` 排序，维护目录和筛选。
- `clip-worker.py`：单个常驻 CPU CLIP 文本编码器、预计算向量检索，无联网下载。
- `client.mjs`：独立浏览器通信模块，发布为 `forge/server-retrieval-client.mjs`，不导入模型、向量或 WASM。
- `gallery-search.service`：独立 systemd 单元，CPU 总额一核，内存硬上限 650 MiB，失败后自动重启。
- `snapshot-assets.mjs`：为服务输入生成版本清单，不改项目冻结基线。
- `api.test.mjs`、`verify-live.mjs`、`verify-recovery.py`：接口测试、线上原始资源结果对照、进程故障恢复测试。

## 接口

前缀为 `/api/retrieval/v1`。JSON 响应为 `Cache-Control: no-store`。

| 方法和路径 | 用途 |
| --- | --- |
| `GET /health` | 服务就绪状态、资源版本和记录数 |
| `GET /catalog` | 轻量目录：`version, N, ids, figs`，不含 BM25、向量或模型 |
| `POST /search` | `{version, query, filters, offset, limit}`；返回行号、ID、分数、原因和总数 |
| `POST /similar` | `{version, id, allowedIds?, limit?}`；返回相似图片 |

`filters` 支持 `venue/year/tier/pattern`。客户端先获取目录，查询携带该目录的版本；版本不一致返回 409，要求刷新。查询内容仅放在 POST 请求体，服务不记录原始查询。

一个推理同时执行，最多 16 个请求排队；排队最多 5 秒，推理最多 8 秒。超过容量返回 503，单个来源突发额度 20、补充速率每秒 2 次，超过返回 429。反向代理接入后必须覆盖 `X-Gallery-Client-IP` 为真实客户端地址，不能信任外部同名头。

## 当前安装

- 服务代码：`/opt/gallery-search`。
- 独立依赖：`/opt/gallery-search/deps`，ONNX Runtime 1.23.2、NumPy 2.2.6、tokenizers 0.22.1。
- 只读资源：`/opt/gallery-static/releases/20261204-c00271a93f0d/forge`。
- 资源版本：`df489228573d35ac5a97`，3,449 条记录。
- systemd：`gallery-search.service` 已启动并启用开机自启。

资源固定为不可变发布目录；后续静态发布不会自动更换检索索引。目录清理必须保留服务正在引用的发布版本。更新数据需先对新资源重建独立版本清单、验收，再切换服务和客户端目录，不能让资源在运行中被覆盖。

## 验证与运维

本地运行 `node --test services/server-retrieval/api.test.mjs`。腾讯云上运行 `node /opt/gallery-search/verify-live.mjs` 会调用真实 CLIP，包含短时突发压测，应在低峰进行；故障恢复脚本会主动重启且终止本服务的 CLIP 子进程，不能当作普通健康检查反复执行。

服务器健康检查：`curl -fsS http://127.0.0.1:8092/api/retrieval/v1/health`。

独立服务回退：`sudo systemctl stop gallery-search`。先恢复对应前端发布版本与 API 路由，再停服务；不要删除已有静态资源、其他服务或冻结档案。

完整测试数据、限制和待授权接入范围见 `artifacts/server-retrieval-20261204/服务端检索实现与接入范围.md`。

发布由 `deploy-server-retrieval.yml` 使用上一份已上线 artifact 构建，只替换步骤一检索 HTML 范围并新增通信模块；其余 3,751 个文件逐字节保留。步骤三、步骤四未修改。原冻结检查的既有失败仍保留，不重录基线。
