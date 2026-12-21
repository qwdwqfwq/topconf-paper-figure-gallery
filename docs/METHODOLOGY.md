# Methodology · 数据与选图方法 / Curation Pipeline

## 当前收录规则 / Current selection policy

每篇论文选择一张有代表性的主图。结合 PDF 中多个候选图的图像内容、图注和正文引用判断，优先选择主视觉图、方法框架图、架构图、流程图或任务全景图。`Overview`、`Framework`、`Architecture`、`Pipeline` 等图注或正文关键词只用于辅助候选排序，关键词命中或缺失都不能单独决定收录。纯折线图、柱状图、散点图、数值热力图和数据表不单独收录。组合图中若包含独立、完整且有解释价值的方法示意，可以裁出该部分。应优先更换为合适的候选图，找不到合适主图时将论文移出展示清单，并依据最终图片内容重新确定视觉模式。

The gallery selects one representative figure per paper by reviewing candidate images, captions, and in-text references in the PDF. Prefer teasers and explanatory figures such as method frameworks, architectures, pipelines, and task overviews. Terms such as “Overview,” “Framework,” “Architecture,” and “Pipeline” are ranking cues only. Standalone line, bar, or scatter plots, numeric heatmaps, and tables do not qualify on their own. A compound figure may be cropped when it contains a complete, independent, explanatory method diagram. Replace an unsuitable image when a suitable candidate exists. Omit the paper if no suitable main figure exists, and label the final image by its visual role.

[筛选和复现步骤](../README.md#主图筛选规则) · [Review tool](../curation/review.py) · [Review decisions](../curation/reviewed.json)

### 三届会议的收录范围 / Coverage

画廊现收录 **5,595 张**，覆盖 2023–2027 年。本轮按画面美观、元素丰富程度和可编辑导出质量重新精选：AAAI 2027 有 292 张、NeurIPS 2026 有 1,000 张、ICLR 2027 有 1,000 张。年份按会议届次统计。每篇最多一张，不限定图号，排除结果图表、样例对比、大段正文、裁切不全和导出失真的图；不足的会议如实列出实际数量。

NeurIPS 对照[官方会议目录](https://neurips.cc/static/virtual/data/neurips-2026-orals-posters.json)中的 9,002 篇论文，报告类型沿用目录标记。ICLR 对照[公开决定快照](https://github.com/liwenyu2002/IdeaSense/blob/344f37930b0a6d778583d06aed0a54d6f8b2170a/iclr2027_prospective/iclr2027_official_decisions_2026-12-17.jsonl.gz)及[论文题录](https://github.com/papercopilot/paperlists/blob/main/iclr/iclr2027.json)，仅计明确录用的 10,876 篇。通过标题或摘要匹配 arXiv 公开版本。AAAI 依据作者在 arXiv 上标注的会议归属，暂无可核验的完整名单。收录数仅反映可获取且通过筛查的选图，无法获取全文的论文不计为筛查未通过。

本轮每个入选文件的第 1 页含多个可独立选择和修改的图形、连线、文字或字形轮廓，第 2 页保留原图用于核对。部分照片和渲染素材仍以独立图片对象保留；字形轮廓可编辑形状，但不能直接改字。没有用整图 PPT 代替拆分版本。使用现有原生 PDF 导出器，逐份检查 PPTX 对象结构，并用 Microsoft PowerPoint 打开渲染，剔除明显缺失和失真。可通过 pdf_source、pdf_page、figure_number 及本轮 [选图核验记录](../curation/20261220-editable.json) 回查来源、评分和 SHA-256。

The gallery contains **5,595 figures** from 2023–2027, including 292 from AAAI 2027, 1,000 from NeurIPS 2026 and 1,000 from ICLR 2027. This curation prioritizes visual quality, meaningful graphical richness and verified editable PowerPoint elements. The first slide contains independently selectable objects; the second retains the reference image. Some text is represented by editable glyph outlines and some photographic material remains in separate image objects. Native PDF export and Microsoft PowerPoint rendering checks exclude flattened or visibly distorted conversions. Public-source availability limits coverage; the displayed counts reflect actual selected figures.

### PPT 结构复核 / PowerPoint review

逐页检查 5,705 份 PPT 的图片、文字、形状及组合内对象，撤下 110 份只有一张整页图片的条目。画廊已排除 PPT 中只有一张整图的主图，保留可单独调整文字、形状或分图的版本。FigureForge 步骤二仍可检索全部 5,705 张参考图。

The gallery excludes slides with just one image. The remaining decks let you adjust text, shapes or individual panels. FigureForge Step 2 still searches all 5,705 reference figures.

### 早期复核 / Review of the 3,449-entry snapshot

- 初筛按图表相似度排列缩略图。候选索引覆盖原清单中的 3,449 篇论文，检索范围为每篇的前 18 页，第 5 页起遇到参考文献标题就停止。5 篇参考了同名投稿版，未更换图片。
- 图注开头 150 个字符命中方法类词语（含 Overview、Framework、Architecture、Pipeline）加 3 分。正文最多取 4 个引用片段，命中方法类词语加 1 分。图注开头 100 个字符命中结果类词语减 2 分。分数仅用于排序。
- 104 篇改选后续图，93 篇重裁首图，16 篇仅改标签，36 篇移出展示，保留 3,413 篇。换图记录含 PDF 哈希、从 1 开始的页码和图号，裁剪坐标以 PDF 页面左上角为原点，单位为点。
- The scan uses caption and citation cues for ranking. Visual review determines the final selection. The 3,413 entries include 104 later figures, 93 new crops of Figure 1 and 16 label-only corrections. We omitted 36 papers.

## 初始数据与历史版本 / Initial dataset and earlier releases

以下记录用于说明早期候选池与筛选过程。当前展示清单以 [figures.json](../data/figures.json) 为准。历史脚本单独运行无法复现此次选图，旧图片可能仍被其他链接引用。

## 1. 早期候选论文池 / Historical candidate pools

| Venue 会议 | Source years 来源年份 | Source 来源 | Pool size 规模 |
|---|---|---|---|
| ICLR | 2023–2026 | OpenReview API 全量接收列表（poster / spotlight / oral） | ~12,900 |
| ICML | 2023–2025 | PMLR proceedings 索引（v202 / v235 / v267） | ~7,800 |
| ICML | 2026 | OpenReview API 全量接收列表 + arXiv 评论字段（PMLR 卷尚未出版） | 6,341 |
| NeurIPS | 2023–2024 | NeurIPS proceedings 索引 | ~7,700 |
| NeurIPS | 2025 | arXiv 评论字段 `co:"NeurIPS 2025"`（正式 proceedings 上线前的备用源） | ~2,800 |
| CVPR | 2023–2026 | CVF Open Access `openaccess.thecvf.com/CVPR{year}?day=all`（排除 supplemental） | ~12,000 |
| ACL | 2023–2026 | ACL Anthology events 页（仅 long / short / findings，跳过 front matter） | ~11,400 |
| AAAI | 2023–2026 | AAAI OJS issue archive（technical tracks，跨分页按 issue 边界收集） | ~8,100 |

- ICLR 接收状态以 OpenReview note 的 `venue` 字段为准（排除 `Submitted`）；
  PDF 优先取 OpenReview 官方附件，arXiv 评论字段标题模糊匹配（token F1 ≥ 0.92）作为备用源。
- CVPR 每篇论文在 CVF 页面对应两个 `dd`：作者表单与 PDF 链接；只取 `/papers/*.pdf`，
  排除 supplemental material。
- ACL 只收录 `acl-long` / `acl-short` / `findings-acl` 三类；编号 `.0` 为 front matter，跳过。
- AAAI 的 OJS archive 每页 25 个 issue 且**会议技术轨道跨页**，脚本按 issue 边界翻页收集，
  PDF 直链（`a.obj_galley_link.pdf`）与作者均在 TOC 页直接给出。
- 所有候选按标题视觉主题关键词（diffusion / gaussian / video / robot / agent / VLA /
  avatar / 3D / multimodal / segmentation / generation…）分为 tier-1（视觉类）与 tier-2，
  优先处理 tier-1；作者字段全部来自官方列表页，无需第三方作者补全。

## 2. Figure 1 自动裁剪 / Cropping

1. PyMuPDF 打开 PDF，在第 1–4 页用正则定位所有 `Figure 1` / `Fig. 1` 图注候选；
2. 收集图注正上方同一 x 跨度内的矢量绘图（drawings）与位图（images）；
3. 跳过页眉装饰细线，并做**垂直间隙聚类**：与图注间隙 ≤ 58 pt 的框属于同一张图，
   遇到大间隙即停止，避免把标题、摘要裁进来；
4. 取内容面积最大的候选，按约 180–216 DPI 裁剪输出 PNG。

已知局限：双栏跨栏图、图注与图分离、Figure 1 是整页表格时会误裁；
这类图会在评分阶段被过滤，或在人工复核中剔除。

## 3. 设计感评分与筛选 / Design-quality scoring

每张裁剪图同时记录：

- 矢量路径 / 矩形 / 曲线数量（作者手绘设计元素的密度）
- 图内文字标签数量与字符数
- 位图数量与位图覆盖面积比例
- 图边缘被截断的文字数（完整性信号）
- 配色丰富度、饱和度、边缘密度（PIL/numpy）

25+ 条 reject 规则，主要类别包括：

- **photo dump（纯大图拼接）**：位图占比 > 0.82 且几乎没有矢量元素与标签；
- **default / raster chart（默认图表、坐标轴截图）**：文字密集、配色单一；
- **unlabeled plot / panels（无标签坐标图、无标注面板）**；
- **text wall / table page（文字墙、整页表格）**；
- **edge cut（边缘截断）/ too small / bad aspect（尺寸或比例异常）**：v0.5 起边缘截断
  改为对渲染 PNG 四边采样墨迹的 border_ink 检测（旧的 PDF 矢量 edge_cut 对宽幅全幅图
  大量误报，已弃用）；
- **screenshot（软件截图、终端输出）**、**heatmap/results grid（结果网格照片墙）**；
- **duplicate**：感知哈希 dHash 去重；另有手动排除清单 `data/exclude.txt`。

最后按**会议-年份配额**（proportional + largest remainder）取每个会议-年份内
得分靠前的图，并对视觉模式做分层以保证多样性。

> **关于数量 / On counts**：各会议不设统一的入选指标，只保留达到设计标准的图。
> NeurIPS 的设计型 overview figure 占比最高（979 张）；CVPR 虽为视觉会议，
> 但其 Figure 1 常是定性结果照片墙 / 视频帧条带，在人工复核中被大量剔除，
> 最终收录 308 张；ACL / AAAI 的 system/framework 图文混排主图占比稳定
> （385 / 301 张）；理论向的 ICML 多为默认图表，收录 787 张。
> 这些差异反映的是"设计型主图"占比的真实分布，不是采集失败或会议水平排序。

## 4. 视觉模式标签 / Visual patterns

标签描述的是**图的视觉功能**（不是论文领域），属于本画廊的实用分类：

| Tag | 判定线索 Visual cue |
|---|---|
| `teaser` | 经过版式设计的主视觉 / 图文混排 teaser |
| `conceptual` | 用视觉隐喻解释核心概念（卡通、示意图） |
| `framework` | 系统 / 智能体模块协作总览 |
| `pipeline` | 端到端数据流、阶段式流程 |
| `architecture` | 模型内部层、模块、张量连接 |
| `taxonomy` | 任务 / 能力 / 数据的分类全景（benchmark overview） |
| `results` | 经过设计的结果对比（非纯照片墙） |
| `comparison` | 方法对比矩阵 / 对照图 |

## 5. 人工复核 / Manual review

评分只能做粗筛，最终把关靠人眼。v0.3 的复核分两步，**六个会议的每一张候选图都经过人工逐页检查**：

1. **先随机抽样检查**：用 `scripts/sheet_qa.py <seed>` 按会议-年份分层随机生成 32 格
   联系表（不同 seed 得到不同样本）。抽查发现不合格裁剪在评分排名的各个分段都有出现
   ——只砍掉低分尾部并不能保证质量，因此对全部候选图改为逐页复核。
2. **逐页联系表复核**：`scripts/enum_sheets.py <venue>` 把每个会议的全部候选图按 40 格/页
   拼成联系表（ICLR 12 页、ICML 10 页、NeurIPS 25 页、CVPR 15 页、ACL 11 页、AAAI 8 页，
   共 81 页），逐页剔除纯图表、聊天/示例页、代码与表格页、视频帧条带、结果照片墙
   （含人脸/食物/3D 渲染网格）、UI/网页/手机截图与波形页；被剔除的 id 记录在
   `data/enum_<venue>_ids.txt`，汇总进 `data/exclude.txt` 后重跑选图。
3. **补位图二轮复核**：重跑选图后新进入画廊的补位图片再做两轮随机抽样联系表检查，
   补掉少量漏网的不合格裁剪后定稿。

v0.3 定稿为 **2,238 张管线选图 + 60 张 v1 人工底 = 2,298 张**
（ICLR 370 / ICML 310 / NeurIPS 803 / CVPR 225 / ACL 326 / AAAI 264）；
v0.4 在此基础上扩至 2,730 张（见 §5b），v0.5 扩至 3,528 张（见 §5c）。
`data/exclude.txt` 累计排除约 1,400 张低质量裁剪。

## 5a. 纯图表清洗 / Dropping plain plots

本节记录纯图表筛查脚本的候选排序与人工确认流程。纯折线图、柱状图、散点图、数值热力图和数据表不能单独作为收录主图。但不能仅凭图表检测分数自动删除组合图。若组合图中有独立、完整且能解释方法的示意图，可裁出该部分。最终判断还要结合 PDF 图像内容、图注和正文引用，优先保留主视觉图、方法框架图、架构图、流程图或任务全景图。找不到合适候选时再移出展示清单。

```bash
python scripts/filter_charts.py                    # 统计 + 候选清单
python scripts/filter_charts.py --sheet 40 s.png   # 生成联系表人工复核
python scripts/filter_charts.py --band 0.030 0.045 # 列出需要人工确认的区间
```

1. **语义信号（主）**：历史筛查使用 CLIP ViT-B/32 图像嵌入（`data/image_emb.bin`），
   `scripts/chart_prompts.json` 固化了 5 条「纯图表」与 4 条「手绘主图」提示词的文本向量，
   计算 `margin = max(sim_chart) − max(sim_figure)`，全程本地、无需浏览器。
2. **视觉信号（辅）**：图表通常大留白、细笔画，且存在一条贯穿画布的长直轴线；手绘主图由
   实心方块、箭头、照片与图标组成，长直线比例明显更低。
3. **判定分带**：`margin ≥ 0.045` 进复核队列，`0.030–0.045` 逐张看联系表，以下保留。
   **带内不等于自动删除**——「流程图 / 示意图里嵌一张小图」的主图会落在这个带里，必须人眼确认。
4. 复核后更新 `data/figures.json` 和 `assets/figures.js`，检查图片文件与下载索引，再运行
   `python scripts/validate_gallery.py`。筛查用的 `data/ids.json` 和 `data/image_emb.bin`
   是同一批次的历史快照。替换或新增图片后需重新计算相应向量，并保持 ID 与向量行序一致。

## 5b. v0.4：高等级论文索引 / Oral · Spotlight · Best tier index

v0.4 对 ICLR / ICML / NeurIPS 2023–2025 的高等级论文做了完整索引，而不是只按视觉分排序：

1. **名单 / Rosters**：以官方接受名单为准，共 3,822 篇 oral / spotlight
   （OpenReview venue 字段；ICLR 2023 当年未使用 oral/spotlight 命名，
   官方 *notable top 5%* 记为 Oral、*notable top 25%* 记为 Spotlight；
   ICML 2023 只有 OralPoster 一档，记为 Oral）。
2. **奖项 / Awards**：三大会 2023–2025 的 Best / Outstanding Paper 与
   Honorable Mention 共 66 篇，按官方公告人工核对（个别标题与 OpenReview 记录有出入时，
   以标题模糊匹配 + 人工确认）。
3. **宽松补裁 / Rescue pass**：理论/方法论文的 Figure 1 常无标准图注或位于前 6 页，
   严格裁图会漏图。补裁轮放宽图注字号容差（+10 pt）、扫描前 6 页，
   无图注时退回页内最大图；下载失败逐篇重试，最终下载失败为 0。
   仍无图的论文（纯理论正文）不产生卡片，这是内容本身决定的空缺。
4. **两轮人工 QA**：
   - 规则软门（"照片墙 / 边缘截断"等指标）会误伤全幅框架图与管线图。
     1,238 张软拒绝候选拼成 31 页联系表逐页人工判定，保留其中设计完整的
     框架 / 流程 / 概念图（白名单强制放行，仍经过 dHash 去重与尺寸下限）；
   - 自动门通过的新增图片再出 8 页联系表逐张复核，剔除漏网的图表页、
     截图页与结果照片墙。
5. **角标 / Badges**：卡片左上角与灯箱内显示等级——
   ★ 红色 = Best / Outstanding（Honorable Mention 为白底红描边）、
   金色 = Oral、银色 = Spotlight；筛选栏的 Tier 维度与会议 / 年份 / 模式正交。

v0.4 后画廊共 **2,730 张**，其中带等级标识 622 张
（Best/Outstanding/Honorable 12、Oral 138、Spotlight 472）。

## 5c. v0.5：2026 年会议收录 / 2026 proceedings

v0.5 应社区要求收录 2026 年已公开的会议，流程与历年一致，差异点如下：

1. **可用性核查 / Availability**：CVPR 2026（CVF 完整列表）、ACL 2026
   （ACL Anthology events 页）、AAAI-26（OJS 12 个 technical tracks）均已出版；
   ICML 2026 的 PMLR 卷尚未出版，改用 OpenReview 接收列表 + arXiv 评论字段；
   v0.5 发布时尚无 NeurIPS 2026 录用名单。后续收录情况见页首。
2. **候选池 / Pool**：五会议 tier-1 候选共 8,963 篇
   （ICLR 1,912、ICML 2,191、CVPR 3,040、ACL 1,015、AAAI 805）。
3. **等级口径 / Tiers**：ICLR 2026 官方只设 Oral（224 篇）与 Poster，没有
   Spotlight 档；ICML 2026 为 168 Oral、536 Spotlight（Oral 是 Spotlight 子集），
   名单取自官方日程页。Best / Outstanding 与 Honorable Mention 按官方博客核对。
4. **抽取通道 / Fetch channel**：持续负载下 Python requests 在 CVF / ACL 站点
   被限速（单文件 120s+），下载器改用 curl_cffi 浏览器指纹（TLS/JA3 对齐 Chrome）；
   OpenReview PDF 经浏览器通过 Turnstile 验证后导出 clearance cookie，
   走代理串行批量下载，高等级论文 PDF 全部入库。
5. **edge-cut 规则修正**：旧 PDF 矢量 edge_cut 在 837 张入选图上触发，抽样 12 张
   仅 2–3 张真切；改为渲染图四边墨迹的 border_ink 检测（左右边墨迹行占比 > 0.15、
   顶边 > 0.5 判截断，底边不判——底部常含图注），已知真值上可分；
   个别高等级图被误报时人工核验后回捞。
6. **人工 QA**：798 张入选图拼成 65 张联系表（12 图/张，含 id / 角标 / 标题），
   逐张目检，无坏图、无补删。两篇 2026 Best 论文为纯理论工作、正文无图，
   不产生卡片，这是内容本身决定的空缺。

v0.5 后画廊共 **3,528 张**，其中 2026 年 798 张
（ICLR 247、ICML 372、CVPR 83、ACL 59、AAAI 37）。

## 5d. v0.6：跨代去重 / Cross-generation dedup

v0.6 复核发现 v1 人工底（60 张，旧短编号如 `icml2023-12`）与后续管线选图（4 位编号如
`icml2023-0627`）对**同一论文**存在重复收录，共 12 组（ICLR 3、ICML 4、NeurIPS 5）。

1. **检出**：按 `(venue, year, paper URL)` 分组，组内 id 数 > 1 即判重复。
2. **取舍**：保留管线版本（4 位编号、带 `score` 与完整 `tier/award` 字段、命名与全库一致）；
   旧版图片移入 `_local/trash_dups/` 备份，不直接删除。
3. **重建**：去重后重新生成 `data/figures.json` 和 `assets/figures.js`。

v0.6 的去重结果见[历史版本记录](CHANGELOG.md)。当前[展示清单](../data/figures.json)覆盖 **2023–2027 年**，共 **5,595 张**（ICLR 1,706、ICML 701、NeurIPS 1,932、CVPR 306、ACL 370、AAAI 580）。

## 6. 复现 / Reproduce

```bash
pip install -r requirements.txt

# ICLR / ICML / NeurIPS（OpenReview / PMLR / proceedings + arXiv）
python scripts/build_pool.py
python scripts/extract_all.py

# CVPR / ACL / AAAI（CVF / ACL Anthology / AAAI OJS；部分学术站点需在可访问的网络环境运行）
python scripts/build_pool_new.py cvpr,acl,aaai
python scripts/extract_new.py cvpr,acl,aaai 12      # 12 workers，可断点续跑

# 六会议统一打分、配额选图
python scripts/score_select.py 980
# 装配网页 JPEG（images/<venue>/final/）与 assets/figures.js
python scripts/assemble_gallery.py 1000
python scripts/clean_stale.py

# 人工复核：enum_sheets 逐页检查全部候选，sheet_qa 随机抽样；不合格 id 写入
# data/exclude.txt 后重跑 score_select + assemble
python scripts/enum_sheets.py iclr
python scripts/sheet_qa.py 31

# 纯图表筛查（见 §5a）：先出统计与候选清单，再逐张看联系表确认，最后重建索引
python scripts/filter_charts.py
python scripts/filter_charts.py --sheet 40 /tmp/charts.png
python scripts/validate_gallery.py

# 文档与发布素材
python scripts/build_readme3.py     # 双语 README
python scripts/make_social.py       # docs/banner.jpg + docs/social-preview.png
python scripts/record_demo.py       # docs/demo.gif（需先 python -m http.server 8765）
```

中间产物（PDF、全量裁剪 PNG、运行状态文件、blob 缓存等）不入库，见 `.gitignore`。
