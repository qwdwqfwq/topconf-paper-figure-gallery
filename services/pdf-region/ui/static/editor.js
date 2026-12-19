"use strict";

const $ = id => document.getElementById(id);
const i18n = GAL_I18N;
const labels = {
  title: ["PDF 取图转 PPT", "PDF to PowerPoint"], gallery: ["画廊", "Gallery"],
  upload: ["上传 PDF", "Open PDF"], pages: ["页面", "Pages"], loading: ["正在读取 PDF…", "Reading PDF…"],
  prev: ["上一页", "Previous page"], next: ["下一页", "Next page"], fit: ["适应宽度", "Fit width"],
  pan: ["滚动", "Pan"],
  zoomIn: ["放大", "Zoom in"], zoomOut: ["缩小", "Zoom out"], remove: ["移除", "Remove"],
  removeTitle: ["删除文档及其结果", "Delete document and results"],
  confirm: ["将删除当前 PDF 和转换结果。确定继续吗？", "Delete this PDF and its results?"],
  drop: ["把论文 PDF 拖到这里", "Drop your paper here"],
  intro: ["选一页，框出要复用的组件，下载单页 PowerPoint。", "Choose a page, select a component and download a PowerPoint slide."],
  choose: ["选择 PDF 文件", "Choose PDF"], demo: ["试用示例", "Try an example"],
  limit: ["支持未加密的 PDF，最大 50 MB，最多 500 页", "Unencrypted PDF · up to 50 MB and 500 pages"],
  ref: ["画廊参考图", "Gallery reference"], source: ["打开原文并下载 PDF ↗", "Get the paper PDF ↗"],
  selection: ["框选区域", "Selection"], clear: ["清空", "Clear"], full: ["选择整页", "Full page"],
  hint: ["拖动框选，拉动四角调整大小。选中后可用方向键微调。", "Drag to select. Resize at the corners or nudge with the arrow keys."],
  adjust: ["用方向键移动选区", "Move selection with arrow keys"], noSelection: ["选区预览", "Selection preview"],
  preview: ["预览对比", "Compare"], close: ["关闭", "Close"],
  convert: ["转换为 PPTX", "Convert to PPTX"], download: ["下载 PPTX", "Download PPTX"],
  again: ["再选一个区域", "Select another region"], done: ["转换完成，点击预览对比原图。", "Ready. Click the preview to compare."],
  noPreview: ["PPTX 已生成。当前无法回渲，预览显示原始选区。", "Slide ready. Office preview unavailable. Showing the original selection."],
  pictures: ["PPTX 已生成。选区中只提取到了图片。", "Slide ready. Only pictures were found in this region."],
  empty: ["未找到可导出的对象，请换一个区域。", "No objects found. Select another region."],
  limits: ["尽量保留可编辑的文字和矢量图形。扫描页和位图保留为图片。", "Text and vector paths are editable where possible. Scans and bitmaps remain images."],
  privacy: ["仅在此服务器处理。移除文档可立即删除文件，闲置一小时后定期清理。", "Processed on this server. Remove deletes files now. Idle uploads expire after one hour."],
  queued: ["排队中…", "Queued…"], cropping: ["正在裁剪…", "Cropping…"],
  extracting: ["正在提取文字与图形…", "Extracting objects…"], reconstructing: ["正在生成幻灯片与预览…", "Rendering the slide…"],
  size: ["文件超过 50 MB。", "File exceeds 50 MB."], encrypted: ["请选择未加密的 PDF。", "Choose an unencrypted PDF."],
  invalid_pdf: ["无法读取文件，请上传有效的 PDF。", "Please choose a valid PDF."],
  page_count: ["请选择 1 到 500 页的 PDF。", "Choose a PDF with 1 to 500 pages."],
  page_size: ["这页尺寸异常，请换一页。", "Invalid page size. Try a different page."],
  bounds: ["选区过小或过窄，请重新框选。", "Select a larger or wider region."],
  too_large: ["选区过大，请缩小范围。", "Select a smaller area."],
  expired: ["文件已失效，请重新上传。", "Document expired. Please upload again."],
  busy: ["任务队列已满，请稍后重试。", "Busy. Please try again soon."],
  network: ["无法连接转换服务，请稍后重试。", "Cannot reach the converter. Try again later."],
  error: ["转换失败，请检查选区或稍后重试。", "Conversion failed. Check the selection or retry."]
};
for (const [index, language] of ["zh", "en"].entries()) {
  i18n.register({[language]: Object.fromEntries(Object.entries(labels).map(([k,v]) => [k,v[index]]))});
}
const {t} = i18n;
let doc, page, selection, drag, pageUrl, observer;
let scale = 1, loading = false, stage = "", failure = "", hasPreview = false, resultType = "";
const paper = $("paper"), box = $("box"), view = $("viewport");
const path = (suffix = "") => "./api/docs/" + doc.id + suffix;
const converting = () => !!stage && stage !== "done";
const frozen = () => loading || !!stage;
const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));

function localize() {
  i18n.apply();
  document.documentElement.lang = i18n.lang;
  $("lang").textContent = i18n.lang === "zh" ? "EN" : "中文";
  refresh();
}
$("lang").onclick = () => i18n.setLang(i18n.lang === "zh" ? "en" : "zh");
document.addEventListener("langchange", localize);

async function api(url, options = {}) {
  const headers = {"X-Gallery-Export": "1", ...options.headers};
  const response = await fetch(url, {...options, headers}).catch(() => { throw Error("network"); });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw Error(data.error || (response.status === 413 ? "size" : "error"));
  }
  return response.status === 204 ? null : response.json();
}

function refresh() {
  const done = stage === "done";
  $("pages").hidden = $("tools").hidden = !doc;
  $("blank").hidden = !!doc;
  $("loading").hidden = !loading;
  $("open").disabled = $("remove").disabled = loading || converting();
  $("prev").disabled = frozen() || !doc || page <= 1;
  $("next").disabled = frozen() || !doc || page >= doc.pages;
  $("number").disabled = frozen();
  $("number").value = page || "";
  $("clear").disabled = frozen() || !selection;
  $("full").disabled = frozen() || paper.hidden;
  $("convert").disabled = loading || !selection;
  $("convert").hidden = !!stage;
  $("status").hidden = !stage;
  const readyMessage = resultType === "pictures" ? "pictures" : hasPreview ? "done" : "noPreview";
  $("status").textContent = done ? t(readyMessage) : stage ? t(stage) : "";
  $("status").classList.toggle("busy", converting());
  $("error").hidden = !failure;
  $("error").textContent = failure ? t(Object.hasOwn(labels, failure) ? failure : "error") : "";
  $("download").hidden = $("again").hidden = !done;
  $("render").hidden = !done || !hasPreview;
  $("empty").hidden = !!selection;
  $("preview").disabled = !selection;
  $("crop").hidden = !selection || (done && hasPreview);
  $("thumbs").inert = frozen();
  draw();
}

function draw() {
  box.hidden = !selection;
  if (!selection) { $("size").textContent = "—"; return; }
  const [x,y,r,b] = selection;
  Object.assign(box.style, {left:x*100+"%", top:y*100+"%", width:(r-x)*100+"%", height:(b-y)*100+"%"});
  const img = $("page"), canvas = $("crop");
  const w = (r-x)*img.naturalWidth, h = (b-y)*img.naturalHeight;
  canvas.width = Math.max(1, Math.round(w));
  canvas.height = Math.max(1, Math.round(h));
  canvas.getContext("2d").drawImage(img, x*img.naturalWidth, y*img.naturalHeight, w,h, 0,0,canvas.width,canvas.height);
  $("size").textContent = canvas.width+" × "+canvas.height+" px";
}
function select(rect) {
  if (frozen()) return;
  selection = rect;
  failure = "";
  refresh();
}
$("full").onclick = () => select([0,0,1,1]);
$("clear").onclick = () => select(null);
$("preview").onclick = () => {
  $("original").src = $("crop").toDataURL();
  $("result").hidden = stage !== "done" || !hasPreview;
  if (!$("result").hidden) $("final").src = $("render").src;
  $("compare").showModal();
};
$("close").onclick = () => $("compare").close();

function zoom(value) {
  const padding = parseFloat(getComputedStyle(view).paddingLeft);
  const width = Math.max(1, view.clientWidth - padding * 2);
  scale = clamp(value, .4, 4);
  paper.style.width = Math.round(width*scale) + "px";
  $("fit").textContent = Math.round(100*scale) + "%";
}
new ResizeObserver(() => zoom(scale)).observe(view);
$("in").onclick = () => zoom(scale*1.25);
$("out").onclick = () => zoom(scale/1.25);
$("fit").onclick = () => zoom(1);
$("pan").onclick = () => $("pan").setAttribute("aria-pressed", String(paper.classList.toggle("pan")));

function thumbnails() {
  observer?.disconnect();
  $("thumbs").replaceChildren();
  $("filename").textContent = $("filename").title = doc.name;
  $("total").textContent = "/ "+doc.pages;
  $("count").textContent = doc.pages;
  observer = new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      if (!isIntersecting) continue;
      target.src = target.dataset.src;
      observer.unobserve(target);
    }
  }, {root:$("thumbs"), rootMargin:"150px"});
  for (let n = 1; n <= doc.pages; n++) {
    const button = document.createElement("button"), image = document.createElement("img");
    image.alt = "";
    image.style.aspectRatio = "1 / 1.414";
    image.style.objectFit = "contain";
    image.dataset.src = path("/pages/"+n+"?thumb=1");
    button.append(image, String(n));
    button.onclick = () => go(n);
    $("thumbs").append(button);
    observer.observe(image);
  }
}

async function go(n, preset = null) {
  $("number").value = page || "";
  if (frozen() || !doc || !Number.isInteger(n) || n < 1 || n > doc.pages || n === page) return;
  loading = true;
  failure = "";
  refresh();
  try {
    const response = await fetch(path("/pages/"+n));
    if (!response.ok) throw Error(response.status === 404 ? "expired" : "page_size");
    const image = new Image();
    image.src = URL.createObjectURL(await response.blob());
    await image.decode();
    if (pageUrl) URL.revokeObjectURL(pageUrl);
    pageUrl = image.src;
    $("page").src = pageUrl;
    await $("page").decode();
    page = n;
    paper.classList.remove("pan");
    $("pan").setAttribute("aria-pressed", "false");
    paper.hidden = false;
    selection = preset;
    $("thumbs").querySelector("[aria-current]")?.removeAttribute("aria-current");
    const current = $("thumbs").children[n-1];
    current.setAttribute("aria-current", "page");
    current.scrollIntoView({block:"nearest"});
    zoom(1);
    view.scrollTo(0,0);
  } catch (e) { failure = e.message; }
  finally { loading = false; refresh(); }
}
$("prev").onclick = () => go(page-1);
$("next").onclick = () => go(page+1);
$("number").onchange = e => go(Number(e.target.value));
$("number").onkeydown = e => { if (e.key === "Enter") e.target.blur(); };

function reset() {
  observer?.disconnect();
  if (pageUrl) URL.revokeObjectURL(pageUrl);
  doc = page = pageUrl = selection = drag = null;
  stage = failure = "";
  $("download").removeAttribute("href");
  $("page").removeAttribute("src");
  paper.hidden = true;
  $("thumbs").replaceChildren();
}

async function openPdf(file) {
  if (loading || converting() || (doc && !confirm(t("confirm")))) return;
  if (file?.size > 50*1024*1024) { failure = "size"; refresh(); return; }
  loading = true;
  refresh();
  try {
    const body = new FormData();
    if (file) body.append("file", file);
    const next = await api("./api/docs"+(file ? "" : "?demo=1"), {method:"POST", body});
    if (doc) await api(path(), {method:"DELETE"}).catch(() => {});
    reset();
    doc = next;
    thumbnails();
    loading = false;
    await go(1, doc.bbox);
  } catch (e) { failure = e.message; }
  finally { loading = false; refresh(); }
}
$("open").onclick = $("browse").onclick = () => $("file").click();
$("file").onchange = e => {
  if (e.target.files[0]) openPdf(e.target.files[0]);
  e.target.value = "";
};
$("demo").onclick = () => openPdf();
$("remove").onclick = async () => {
  if (!doc || loading || converting() || !confirm(t("confirm"))) return;
  loading = true;
  refresh();
  try { await api(path(), {method:"DELETE"}); reset(); }
  catch (e) { if (e.message === "expired") reset(); else failure = e.message; }
  finally { loading = false; refresh(); }
};
window.ondragover = e => { e.preventDefault(); document.body.classList.add("dragging"); };
window.ondragleave = e => { if (!e.relatedTarget) document.body.classList.remove("dragging"); };
window.ondrop = e => {
  e.preventDefault();
  document.body.classList.remove("dragging");
  if (e.dataTransfer.files[0]) openPdf(e.dataTransfer.files[0]);
};

// Normalized coordinates in the displayed page, including its PDF rotation.
function point(e) {
  const rect = paper.getBoundingClientRect();
  return [clamp((e.clientX-rect.left)/rect.width), clamp((e.clientY-rect.top)/rect.height)];
}
function move([l,t,r,b], dx,dy) {
  dx = clamp(dx,-l,1-r);
  dy = clamp(dy,-t,1-b);
  return [l+dx,t+dy,r+dx,b+dy];
}
paper.onpointerdown = e => {
  if (frozen() || drag || e.button !== 0 || paper.classList.contains("pan")) return;
  e.preventDefault();
  paper.setPointerCapture(e.pointerId);
  let [x,y] = point(e);
  const grip = e.target.dataset.grip;
  if (grip) {
    x = selection[grip.includes("w") ? 2 : 0];
    y = selection[grip.includes("n") ? 3 : 1];
  }
  drag = {id:e.pointerId, x,y, old:selection, move:e.target === box};
};
paper.onpointermove = e => {
  if (!drag || drag.id !== e.pointerId) return;
  const [x,y] = point(e), d = drag;
  selection = d.move ? move(d.old, x-d.x, y-d.y) :
    [Math.min(x,d.x), Math.min(y,d.y), Math.max(x,d.x), Math.max(y,d.y)];
  draw();
};
paper.onlostpointercapture = e => {
  if (!drag || drag.id !== e.pointerId) return;
  if (selection && ((selection[2]-selection[0])*paper.clientWidth < 4 ||
                    (selection[3]-selection[1])*paper.clientHeight < 4)) selection = drag.old;
  drag = null;
  select(selection);
  if (selection) box.focus({preventScroll:true});
};
box.onkeydown = e => {
  if (frozen()) return;
  if (e.key === "Escape") return select(null);
  const dir = {ArrowUp:[0,-1], ArrowDown:[0,1], ArrowLeft:[-1,0], ArrowRight:[1,0]}[e.key];
  if (dir) {
    e.preventDefault();
    select(move(selection,dir[0]/paper.clientWidth,dir[1]/paper.clientHeight));
  }
};

$("again").onclick = () => { stage = ""; select(null); };
$("convert").onclick = async () => {
  if (frozen() || !selection) return;
  stage = "queued";
  failure = "";
  refresh();
  try {
    const {job} = await api(path("/jobs"), {
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({page,bbox:selection})
    });
    let retries = 0;
    while (true) {
      await new Promise(resolve => setTimeout(resolve, 1000));
      let result;
      try { result = await api(path()); retries = 0; }
      catch (e) { if (e.message === "network" && ++retries <= 4) continue; throw e; }
      if (result.job !== job) throw Error("expired");
      if (result.state === "error") throw Error(["bounds", "too_large", "empty"].includes(result.error) ? result.error : "error");
      stage = result.state;
      if (stage === "done") {
        const base = path("/jobs/"+job+"/final.");
        resultType = result.result;
        hasPreview = result.preview;
        if (hasPreview) $("render").src = base + "png";
        $("download").href = base + "pptx";
        break;
      }
      refresh();
    }
  } catch (e) { failure = e.message; stage = ""; }
  refresh();
};
localize();
