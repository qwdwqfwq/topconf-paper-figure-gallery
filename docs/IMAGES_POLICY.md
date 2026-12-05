# Images Policy · 图片版权与下架政策

本仓库（Top-Conf Figure Gallery）是一个**非商业、教育与研究用途**的配图灵感索引。
`images/` 下的每一张图都提取自正式发表论文的 **Figure 1 / Teaser**，
版权始终归**原论文作者与出版方**所有，本仓库不对图片本身主张任何版权。

## 来源与许可

| 会议 | 论文来源 | 常见许可 |
|---|---|---|
| ICLR | OpenReview 接收论文（PDF），少量经 arXiv | OpenReview / CC BY 4.0 |
| ICML | PMLR proceedings | CC BY 4.0 |
| NeurIPS | NeurIPS proceedings（2025 年部分来自 arXiv） | CC BY 4.0（NeurIPS 2023 起） |
| CVPR | CVF Open Access（openaccess.thecvf.com，不含 supplemental） | 多为 CC BY 4.0（以论文页标注为准） |
| ACL | ACL Anthology（long / short / findings） | CC BY 4.0（ACL 2021 起默认） |
| AAAI | AAAI OJS / proceedings 正式出版 PDF | AAAI 与作者保留版权，按学术合理使用收录 |

- 每张图在 `data/figures.json` 与网页卡片中都标注了**论文标题、全部作者、论文链接与 PDF 来源**。
- 经 arXiv 获取的论文可能采用不同的默认许可，对应记录的 `pdf_source` 字段会标明来源。
- 代码与工具链采用 MIT 许可（见 [LICENSE](../LICENSE)），该许可**不覆盖** `images/` 中的论文图片。

## 合理使用声明

这些图片仅用于：

1. 学术配图的**教育性参考与灵感索引**；
2. 指向原文的**导航与评论性展示**；
3. 非商业、非营利的研究与教学。

每张图均保留完整署名与原文链接，且不会作为独立商品或素材包分发。

## 侵权下架（Takedown）

如果您是某张图片的版权方（作者、出版方或其代理），
认为本仓库的收录不符合您的许可意愿或构成侵权，请：

- 提一个 Issue（使用 **Image removal request** 模板），或
- 发邮件至 **939123836@qq.com**，注明论文标题 / 图片编号（如 `neurips2024-19`）。

我们会在**核实后 72 小时内**删除对应图片与全部衍生引用（网页、README、数据文件），
并在 CHANGELOG 中记录下架。

## 对使用者的提示

若你希望在自己的作品中复用某张图，请以**原论文与出版方的许可为准**，
不要直接依据本仓库的存在推断可商用；CC BY 4.0 图片在复用时也请保留原始署名。
