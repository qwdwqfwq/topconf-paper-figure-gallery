# 后端服务

画廊的后端服务统一放在本目录，便于从仓库首页找到前端和项目说明。

| 目录 | 用途 |
| --- | --- |
| [analytics](analytics/) | 匿名访问统计 |
| [infistar-image-relay](infistar-image-relay/) | 步骤三生图请求与任务恢复 |
| [nonelinear-relay](nonelinear-relay/) | NoneLinear 请求转发与流式响应 |
| [pdf-region](pdf-region/) | 从画廊卡片一键导出 PPTX，或上传 PDF 手动框选（可选） |
| [reference-analysis-backend](reference-analysis-backend/) | 参考图分析与访问入口 |
| [revision-image-jobs](revision-image-jobs/) | 图片修改任务、上传与结果恢复 |
| [revision-image-receiver](revision-image-receiver/) | 图片修改结果接收 |
| [server-retrieval](server-retrieval/) | 腾讯云服务端 CLIP 检索 |

在仓库根目录运行测试时，使用 `services/<服务目录>/...` 路径。各服务的配置文件保留在各自目录中。

此次整理只调整仓库中的目录及引用路径；线上接口地址、服务器运行目录和服务配置保持原样。
