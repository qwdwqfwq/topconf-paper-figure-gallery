# 腾讯云静态站发布同步

`Sync published Pages to Tencent` 是新增的独立任务，不修改原有 Pages 工作流和步骤一至四代码。其他 main 工作流成功完成后触发；每小时重试一次，也可在 Actions 手动运行。

同步源是 GitHub Pages **最近成功部署的 github-pages artifact**，不是仓库 HEAD。当前 Pages 使用隔离构建、组合历史发布产物；直接复制仓库会覆盖线上已有功能。任务会跳过较新的失败部署，检查发布来源、分支、artifact SHA256，安全解包并生成逐文件 SHA256 清单，只上传腾讯云缺失或不同的文件。

腾讯云 `/opt/gallery-static/current` 原子切换到完整的新发布目录。未改变文件及其压缩文件复用；改变文件的旧压缩副本丢弃并重新生成 gzip，避免模型目录缓存仍返回旧内容。切换后使用真实 HTTPS 域名检查首页、forge 页面和模型目录的原文、gzip 响应，再保存发布凭据 `/opt/gallery-static/state/current.json`。失败恢复原目录，旧版本保留供人工回退。任务再次运行会核对全站文件，版本一致时跳过下载。

Actions 使用仓库 secret `TENCENT_STATIC_SSH_KEY`。它对应服务器专用 `gallery-publish` 用户，SSH 强制命令仅开放 `inventory`、`deploy`；不能登录交互 shell、执行任意命令或改后台配置。服务器 root 拥有 `/usr/local/lib/gallery-static-sync.py` 和 sudoers 规则。仓库 `.github/tencent-known-hosts` 固定已核实的 SSH 主机公钥。更换服务器或凭据时应同时维护这些配置。

验证入口：Actions 中查看该工作流的 `Tencent static publication` 摘要及 `tencent-sync-result` 产物，包含源发布 run、deployment、文件树哈希和核验文件数。没有成功的 Pages 发布时不会用未发布代码覆盖腾讯云。新工作流中的单元测试覆盖增量同步、冻结页面字节保留、旧压缩内容清除、HTTP 检查失败回滚、篡改修复、拒绝危险归档以及失败发布筛选。
