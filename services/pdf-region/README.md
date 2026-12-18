# PDF 取图转 PPT

打开参考图详情，点击「一键导出 PPTX」，页面会显示获取论文、定位和转换进度。保留这个标签页即可继续看其他卡片。转换完成后浏览器自动下载单页 PPTX。如果浏览器拦截下载，可返回原卡片点击「再次下载 PPTX」。同一会话内会复用尚未过期的结果。

## 本地启动

建议使用 Linux、Python 3.11、LibreOffice Impress 25.8 和论文所用字体。转换器使用 [FigureSlide](https://github.com/yinlikestudy/Pixel2Primitives-Release/tree/86a072a55650df09cd0b56b954f938ff37361fce/pdf2ppt) 的 Web API 与任务队列，运行时需保留这份源码，单独安装 Python 包不包含 Web 服务。

在画廊仓库根目录运行以下命令。已有相同版本的 FigureSlide 时，可跳过克隆步骤并调整 `FIGURESLIDE_ROOT`。

```bash
git clone https://github.com/yinlikestudy/Pixel2Primitives-Release.git ../Pixel2Primitives-Release
git -C ../Pixel2Primitives-Release checkout 86a072a55650df09cd0b56b954f938ff37361fce
export FIGURESLIDE_ROOT="$(realpath ../Pixel2Primitives-Release/pdf2ppt)"
python3.11 -m venv ../pdf-region-venv
source ../pdf-region-venv/bin/activate
python -m pip install -e "$FIGURESLIDE_ROOT"
python services/pdf-region/server.py --figureslide "$FIGURESLIDE_ROOT" --port 8000
```

打开 <http://127.0.0.1:8000/>。找不到 LibreOffice 时，请将环境变量 `PDF2PPTX_LIBREOFFICE` 指向可执行文件 `soffice`。完整依赖见 [FigureSlide 安装说明](https://github.com/yinlikestudy/Pixel2Primitives-Release/blob/86a072a55650df09cd0b56b954f938ff37361fce/pdf2ppt/README.zh-CN.md)。

## 画廊一键导出

浏览器仅提交画廊 ID。服务从本地目录或画廊记录的公开论文链接读取 PDF，按原画廊采集范围，在前四页中做多尺度图像匹配。题注只用于决定页面搜索顺序。当前要求归一化相关系数至少达到 0.85。若原链接不可用或版本有差异，会用公开论文标题查询 DataCite，在规范化标题唯一匹配时尝试 arXiv 版本并再次核对图片。无法确认时页面会提示手动框选。

已有本地 PDF 时可添加 `--pdf-library /path/to/papers`。服务先查找 `<画廊ID>.pdf`，再尝试 `<画廊ID>/` 子目录下按文件名排序的前五份 PDF，例如 `iclr2023-0286/p0002-r001.pdf`。目录可存整篇论文或单页图，需放在画廊仓库之外。只有卡片导出会查询外部论文来源，手动上传的文档在本地处理。

卡片导出按照原图的范围裁剪。画廊原图如果带有页眉等内容，PPT 也可能保留。PDF 中的文字、矢量路径和图片会分别提取。遇到密集规则的热力图时，服务会在临时选区内把连续色块合成图片，核对回渲和文字后再转换。若最终只得到图片，卡片会提示无法单独编辑文字或形状。

## 手动框选

在参考图详情点「手动框选」，或从首页的「PDF 取图转 PPT」进入。也可以直接打开 `/pdf-region/`。

1. 选择 PDF 或拖入未加密的文件，最大 50 MB、500 页。也可以点「试用示例」。
2. 选择页面，拖动框选。拖动选框或四个角调整位置和大小，方向键可微调。点击缩放百分比恢复适应宽度。触屏可切换滚动模式。
3. 点击「转换为 PPTX」。完成后点击预览，对比原始选区与 LibreOffice 回渲。下载后再选择其他区域，每次转换仅保留最新结果。
4. 点击「移除」删除文档和转换结果。闲置一小时后进入清理范围，每十分钟清理一次。

前端在页面显示坐标系下提交页码和四个归一化坐标。转换器从原 PDF 提取文字、矢量路径和图片。扫描页和位图保留为图片，不进行 OCR。复杂路径可能拆成多个对象，字体替代可能影响排版。请在分享前检查结果并确认有权复用原图。裁剪不提供安全脱敏。

## 部署范围

- 仅启动静态服务器时，入口保持隐藏。同源 `GET /pdf-region/health` 返回成功及 `X-PDF-Region: 1` 时显示手动入口，有 `X-Card-Export: 1` 时同时显示一键导出。现有 FigureForge 生图和重建模块独立运行。
- 预览服务只监听回环地址。通过已有认证代理预览时，可指定 `--proxy-host example.org`，保留请求路径中的 `/pdf-region/`、会话 Cookie 和响应头。纯静态托管无法运行转换器。
- 适用于可信文件和单进程本地运行。上传的文件、结果和诊断日志默认位于 `~/.cache/figgal/pdf-region`，可用 `--jobs-root` 指定仓库外的私有目录。重启会使旧会话失效。
- 面向多用户部署时请先阅读 [FigureSlide 部署说明](https://github.com/yinlikestudy/Pixel2Primitives-Release/blob/86a072a55650df09cd0b56b954f938ff37361fce/pdf2ppt/SECURITY.md)，配置访问控制、隔离 PDF 和办公软件进程、限制资源并使用生产 WSGI 服务。

## 验证

```bash
python services/pdf-region/test_server.py -v
node --check services/pdf-region/ui/static/editor.js
python scripts/validate_gallery.py
```

测试用的文档由本地生成，无需联网。可另外打开一张真实的卡片，点击导出后切换至下一张，检查下载的 PPTX 是否仍对应最初选择的图片。手动测试时，可以上传多页 PDF，切换到第二页并放大后框选一部分，检查导出的 PPTX 是否只包含选区。用另一个浏览器会话访问结果应返回 404。移除后原会话也不能再下载。

转换由 yinlikestudy 的 [Pixel2Primitives / FigureSlide](https://github.com/yinlikestudy/Pixel2Primitives-Release/tree/86a072a55650df09cd0b56b954f938ff37361fce/pdf2ppt) 提供，原项目采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。本集成复用其转换服务，为画廊实现了中英文界面、参考图上下文和独立的文件生命周期配置。
