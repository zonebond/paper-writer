/* ============================================================
   砚台 · AI 写作工坊 — 前端逻辑(纯静态可运行)
   - 无后端时自动进入 DEMO 模式:内置模拟 AI(规则变换 + 打字机流)
   - 检测到后端(/api/health 且已配置 Key)时自动切换真实 AI
   ============================================================ */

"use strict";

const $ = (sel) => document.querySelector(sel);

const els = {
  docList: $("#doc-list"),
  title: $("#doc-title"),
  content: $("#doc-content"),
  wordCount: $("#word-count"),
  saveStatus: $("#save-status"),
  selectionHint: $("#selection-hint"),
  keyStatus: $("#key-status"),
  demoBadge: $("#demo-badge"),
  aiPane: $("#ai-pane"),
  aiPaneTitle: $("#ai-pane-title"),
  aiOutput: $("#ai-output"),
  aiDiff: $("#ai-diff"),
  aiTabs: $("#ai-tabs"),
  aiPaneFoot: $("#ai-pane-foot"),
  btnStop: $("#btn-ai-stop"),
  composeDialog: $("#compose-dialog"),
  selectionBar: $("#selection-bar"),
  customInstruction: $("#custom-instruction"),
};

/* ============ 通用 UI:Toast 与确认框 ============ */

function toast(msg) {
  const node = document.createElement("div");
  node.className = "toast";
  node.textContent = msg;
  $("#toast-wrap").appendChild(node);
  setTimeout(() => {
    node.classList.add("out");
    node.addEventListener("animationend", () => node.remove(), { once: true });
  }, 2200);
}

function confirmDialog(title, message) {
  return new Promise((resolve) => {
    const dlg = $("#confirm-dialog");
    $("#confirm-title").textContent = title;
    $("#confirm-message").textContent = message;
    const ok = $("#btn-confirm-ok");
    const cancel = $("#btn-confirm-cancel");
    const done = (val) => {
      ok.onclick = cancel.onclick = dlg.onclose = null;
      dlg.close();
      resolve(val);
    };
    ok.onclick = () => done(true);
    cancel.onclick = () => done(false);
    dlg.onclose = () => resolve(false);
    dlg.showModal();
  });
}

/* ============ 文档存储 ============ */

const STORE_KEY = "paper-writer/docs";
const ACTIVE_KEY = "paper-writer/active";

let docs = [];
let activeId = null;

const SAMPLE_DOCS = [
  {
    title: "欢迎使用砚台",
    content: `这是一个 AI 写作工作台的交互演示。你现在看到的一切都不依赖后台——内置的模拟 AI 会以流式打字的方式回应每一个操作。

## 试试这些交互

1. 选中下面这段文字,会浮出一个快捷工具条:

我觉得写作是一件很难的事情,因为你要把脑子里很多模糊的想法,变成非常清楚的文字,但是大部分时候我们都做不到。

2. 选中后点「✨ 润色」,右侧会滑出结果面板,生成完成后切换到「对比」标签,可以逐字看到改动。

3. 点击右上角「🪄 AI 创作」,从一个主题生成全文;顶部工具栏还有续写、扩写、精简、校对、翻译、改语气、摘要、大纲、拟标题。

4. 其他值得一试的:👁 Markdown 预览、⤓ 导出、🕘 版本历史(应用 AI 结果前会自动快照)、🌓 深色模式。

> 所有文档自动保存在浏览器本地,放心试。`,
  },
  {
    title: "城市里的秋天",
    content: `城市里的秋天来得很安静。它不像乡野那样,有大片的稻田忽然变黄,有候鸟成群结队地掠过天空。它只是在某一个清晨,让你推开窗的时候,闻到空气里有一点点凉,有一点点桂花的甜。

我很喜欢这个季节的傍晚。下班的人群从写字楼里涌出来,路灯一盏一盏亮起,梧桐叶子在风里打着旋落下来,落在匆忙的肩膀上。大家都走得很快,但是偶尔也有人停下来,抬头看一眼天空。那一眼里面,藏着许多没有说出口的心事。

秋天是一个适合写作的季节。因为天气凉了,人就静了;人静了,那些在夏天被蝉鸣盖住的念头,就会一个一个浮上来。`,
  },
];

function loadDocs() {
  try {
    docs = JSON.parse(localStorage.getItem(STORE_KEY)) || [];
  } catch {
    docs = [];
  }
  if (docs.length === 0) {
    // 首次访问:预置示例文档,让演示一打开就"活"起来
    docs = SAMPLE_DOCS.map((s, i) => ({ ...newDoc(), ...s, updatedAt: Date.now() - i * 60000 }));
  }
  activeId = localStorage.getItem(ACTIVE_KEY);
  if (!docs.some((d) => d.id === activeId)) activeId = docs[0].id;
}

function newDoc() {
  return {
    id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: "",
    content: "",
    versions: [],
    updatedAt: Date.now(),
  };
}

function activeDoc() {
  return docs.find((d) => d.id === activeId);
}

let saveTimer = null;
function persist() {
  els.saveStatus.textContent = "保存中…";
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    localStorage.setItem(STORE_KEY, JSON.stringify(docs));
    localStorage.setItem(ACTIVE_KEY, activeId);
    els.saveStatus.textContent = "已保存";
  }, 350);
}

/* ============ 文档列表 ============ */

function relativeTime(ts) {
  const diff = Date.now() - ts;
  if (diff < 60000) return "刚刚";
  if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
  if (diff < 604800000) return `${Math.floor(diff / 86400000)} 天前`;
  return new Date(ts).toLocaleDateString("zh-CN");
}

function renderDocList() {
  els.docList.innerHTML = "";
  const sorted = [...docs].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const doc of sorted) {
    const item = document.createElement("div");
    item.className = "doc-item" + (doc.id === activeId ? " active" : "");
    item.innerHTML = `
      <div class="doc-item-row">
        <span class="doc-item-title"></span>
        <span class="doc-item-time">${relativeTime(doc.updatedAt)}</span>
        <button class="doc-item-del" title="删除文档">✕</button>
      </div>
      <div class="doc-item-snippet"></div>`;
    item.querySelector(".doc-item-title").textContent = doc.title || "无标题文档";
    item.querySelector(".doc-item-snippet").textContent =
      doc.content.replace(/[#>*`\n-]/g, " ").trim().slice(0, 32) || "(空白文档)";
    item.addEventListener("click", () => switchDoc(doc.id));
    item.querySelector(".doc-item-del").addEventListener("click", async (e) => {
      e.stopPropagation();
      if (await confirmDialog("删除文档", `确定删除「${doc.title || "无标题文档"}」?此操作不可恢复。`)) {
        deleteDoc(doc.id);
      }
    });
    els.docList.appendChild(item);
  }
}

function switchDoc(id) {
  activeId = id;
  const doc = activeDoc();
  els.title.value = doc.title;
  els.content.value = doc.content;
  exitPreview();
  updateWordCount();
  renderDocList();
  persist();
}

function deleteDoc(id) {
  docs = docs.filter((d) => d.id !== id);
  if (docs.length === 0) docs = [newDoc()];
  if (activeId === id) activeId = docs[0].id;
  switchDoc(activeId);
  toast("文档已删除");
}

/* ============ 编辑器 ============ */

function updateWordCount() {
  const text = els.content.value;
  const len = text.replace(/\s/g, "").length;
  const paras = text.split(/\n\s*\n/).filter((p) => p.trim()).length;
  const minutes = Math.max(1, Math.round(len / 400));
  els.wordCount.textContent = len ? `${len} 字 · ${paras} 段 · 约 ${minutes} 分钟读完` : "0 字";
}

function touchDoc() {
  const doc = activeDoc();
  doc.title = els.title.value;
  doc.content = els.content.value;
  doc.updatedAt = Date.now();
  updateWordCount();
  renderDocList();
  persist();
}

els.title.addEventListener("input", touchDoc);
els.content.addEventListener("input", touchDoc);

$("#btn-new-doc").addEventListener("click", () => {
  const doc = newDoc();
  docs.push(doc);
  switchDoc(doc.id);
  els.title.focus();
});

/* ============ 选区与浮动工具条 ============ */

function getSelection() {
  const { selectionStart: start, selectionEnd: end } = els.content;
  if (start === end) return null;
  return { start, end, text: els.content.value.slice(start, end) };
}

function updateSelectionHint() {
  const sel = getSelection();
  els.selectionHint.textContent = sel
    ? `已选中 ${sel.text.replace(/\s/g, "").length} 字 — AI 工具将只处理选中部分`
    : "";
}

document.addEventListener("selectionchange", () => {
  if (document.activeElement === els.content) updateSelectionHint();
});

els.content.addEventListener("mouseup", (e) => {
  setTimeout(() => {
    const sel = getSelection();
    if (sel && sel.text.trim().length >= 2) {
      els.selectionBar.hidden = false;
      const bw = els.selectionBar.offsetWidth;
      const bh = els.selectionBar.offsetHeight;
      let x = e.clientX - bw / 2;
      let y = e.clientY + 16;
      x = Math.max(12, Math.min(x, window.innerWidth - bw - 12));
      if (y + bh > window.innerHeight - 12) y = e.clientY - bh - 12;
      els.selectionBar.style.left = `${x}px`;
      els.selectionBar.style.top = `${y}px`;
    } else {
      els.selectionBar.hidden = true;
    }
  }, 0);
});

document.addEventListener("mousedown", (e) => {
  if (!els.selectionBar.contains(e.target) && e.target !== els.content) {
    els.selectionBar.hidden = true;
  }
});

/* 快捷按钮 */
els.selectionBar.querySelectorAll("[data-quick]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const sel = getSelection();
    if (!sel) return;
    els.selectionBar.hidden = true;
    const action = btn.dataset.quick;
    runAI({
      action,
      text: sel.text,
      option: action === "translate" ? $("#translate-lang").value : "",
      target: { start: sel.start, end: sel.end },
      context: els.content.value,
    });
  });
});

function runCustom() {
  const sel = getSelection();
  const instruction = els.customInstruction.value.trim();
  if (!sel || !instruction) return;
  els.selectionBar.hidden = true;
  els.customInstruction.value = "";
  runAI({
    action: "custom",
    text: sel.text,
    instruction,
    target: { start: sel.start, end: sel.end },
    context: els.content.value,
  });
}

$("#btn-custom-run").addEventListener("click", runCustom);
els.customInstruction.addEventListener("keydown", (e) => {
  if (e.key === "Enter") runCustom();
});

/* ============ AI 引擎:真实后端 / 内置模拟 ============ */

let backendMode = "demo"; // "demo" | "live"

async function detectBackend() {
  try {
    const res = await fetch("/api/health", { signal: AbortSignal.timeout(1500) });
    const data = await res.json();
    if (data.ok && data.keyConfigured) {
      backendMode = "live";
      els.keyStatus.innerHTML = '<i class="dot"></i> 已连接 AI 服务';
      els.keyStatus.className = "key-status ok";
      els.demoBadge.hidden = true;
      return;
    }
  } catch { /* 静态托管 / file:// — 进入演示模式 */ }
  backendMode = "demo";
  els.keyStatus.innerHTML = '<i class="dot"></i> 演示模式 · 内置模拟 AI';
  els.keyStatus.className = "key-status demo";
  els.demoBadge.hidden = false;
}

/* —— 真实后端:消费 SSE 流 —— */

async function* realStream(payload, signal) {
  const res = await fetch("/api/write", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || `请求失败(${res.status})`);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop();
    for (const chunk of chunks) {
      const ev = chunk.match(/^event: (.+)$/m)?.[1];
      const data = chunk.match(/^data: (.+)$/m)?.[1];
      if (!ev || !data) continue;
      const parsed = JSON.parse(data);
      if (ev === "delta") yield parsed.text;
      else if (ev === "error") throw new Error(parsed.message);
    }
  }
}

/* —— 模拟 AI:规则变换 + 模板,打字机式输出 —— */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function applyRules(text, rules) {
  let out = text;
  for (const [from, to] of rules) out = out.split(from).join(to);
  return out;
}

const POLISH_RULES = [
  ["我觉得", "在我看来,"], ["很多", "诸多"], ["很难", "颇有难度"], ["很喜欢", "格外钟情于"],
  ["很安静", "悄无声息"], ["很快", "匆促"], ["很", "颇为"], ["非常", "十分"],
  ["但是", "然而"], ["因为", "由于"], ["所以", "因此"], ["如果", "倘若"],
  ["知道", "深知"], ["看到", "望见"], ["现在", "如今"], ["大部分", "多数"],
  ["东西", "事物"], ["事情", "事"], ["一点点", "一缕"],
];

const SENTENCE_SPLIT = /(?<=[。!?!?])/;

function splitSentences(text) {
  return text.split(SENTENCE_SPLIT).filter((s) => s.trim());
}

const EXPAND_FILLERS = [
  "这一点,在日常的细节里体现得尤为真切。",
  "若是细想,其中其实藏着不少耐人寻味的层次。",
  "类似的体验,想必许多人都曾在某个瞬间与之相遇。",
  "把时间拉长来看,这种感受会变得愈发清晰。",
];

const MOCK_TRANSLATIONS = {
  英文: `Autumn arrives quietly in the city. It does not announce itself the way it does in the countryside — no sudden gold sweeping across rice fields, no flocks of migratory birds crossing the sky. It simply waits for a certain morning when you push open the window and catch a faint coolness in the air, and with it, the sweetness of osmanthus.

(演示译文 · 接入真实后端后将翻译你的原文)`,
  日文: `都会の秋は、静かにやってくる。田園のように、稲田が一斉に黄金色へ変わることも、渡り鳥が群れをなして空を横切ることもない。ある朝、窓を開けた瞬間、空気の中にほのかな涼しさと、金木犀の甘い香りを感じる——それだけのことだ。

(デモ翻訳 · 本物のバックエンドに接続すると原文が翻訳されます)`,
  法文: `L'automne arrive en silence dans la ville. Il ne s'annonce pas comme à la campagne — pas de rizières qui jaunissent soudain, pas de vols d'oiseaux migrateurs traversant le ciel. Il attend simplement un matin où, en ouvrant la fenêtre, vous sentez une légère fraîcheur dans l'air, et le parfum sucré de l'osmanthe.

(Traduction de démonstration)`,
  德文: `Der Herbst kommt leise in die Stadt. Er kündigt sich nicht an wie auf dem Land — keine Reisfelder, die plötzlich golden werden, keine Zugvögel, die in Scharen den Himmel überqueren. Er wartet nur auf einen bestimmten Morgen, an dem man das Fenster öffnet und eine leichte Kühle in der Luft spürt, dazu die Süße der Osmanthusblüte.

(Demo-Übersetzung)`,
  中文: `城市里的秋天来得很安静。它不像乡野那样张扬,只是在某个清晨,让你推开窗时,闻到空气里的一点凉意和桂花的甜。

(演示译文 · 接入真实后端后将翻译你的原文)`,
};

function buildMockResult({ action, text, option, instruction }) {
  const firstSentence = splitSentences(text)[0]?.trim().slice(0, 24) || "这个主题";
  switch (action) {
    case "polish":
      return applyRules(text, POLISH_RULES);

    case "proofread":
      return applyRules(text, [
        [",,", ","], ["。。", "。"], ["的的", "的"], [" ,", ","], [" 。", "。"],
        ["在哪", "再哪"], ["以经", "已经"], ["既使", "即使"], ["做为", "作为"],
      ]);

    case "expand": {
      const sentences = splitSentences(text);
      return sentences
        .map((s, i) => s + (i % 2 === 0 ? EXPAND_FILLERS[i / 2 % EXPAND_FILLERS.length] : ""))
        .join("");
    }

    case "condense": {
      const sentences = splitSentences(text);
      if (sentences.length <= 2) return sentences[0] || text;
      return sentences.filter((_, i) => i % 2 === 0).join("");
    }

    case "tone": {
      const map = {
        正式严谨: [["我觉得", "笔者认为"], ["很", "甚为"], ["大家", "各方"], ["但是", "然而"], ["你", "您"]],
        轻松口语: [["然而", "不过"], ["因此", "所以说"], ["十分", "特别"], ["倘若", "要是"]],
        温暖真诚: [["但是", "可是"], ["我觉得", "我真心觉得"], ["很", "特别"]],
        简洁干练: [["因为", "因"], ["但是", "但"], ["非常", "极"], ["一点点", "些许"]],
        文艺优美: [["很安静", "静得像一页未写完的信"], ["秋天", "秋日"], ["天空", "苍穹"], ["很", "极"]],
      };
      return applyRules(text, map[option] || []);
    }

    case "translate":
      return MOCK_TRANSLATIONS[option] || MOCK_TRANSLATIONS["英文"];

    case "continue":
      return `\n\n往后的日子里,这种感觉并没有淡去,反而像茶汤一样,在时间里慢慢沉出更深的颜色。我开始留意那些从前被忽略的细节——清晨第一缕穿过窗帘的光,楼下早点摊蒸笼掀开时腾起的白雾,还有夜里偶尔传来的、不知谁家的琴声。

它们都不喧哗,却都在提醒我:生活的质地,正是由这些细小的瞬间编织而成的。写作要做的,不过是俯下身去,把它们一枚一枚拾起来。`;

    case "summarize":
      return `本文围绕「${firstSentence}」展开,以细腻的笔触描摹日常经验中的微妙感受,由外部景物渐次过渡到内心体悟,情感克制而真挚。文章语言凝练,意象选取贴近生活,结尾以富于余味的方式收束,传达出对生活质地的珍视与对书写本身的信念。`;

    case "outline":
      return `# 写作大纲:${firstSentence}

## 一、引入:一个具体的场景
- 从一处真实可感的细节切入,建立画面感
- 点出贯穿全文的核心意象

## 二、展开:由景及人
- 描写场景中的人与他们的状态
- 在叙述中埋入情感线索,避免直接抒情

## 三、转折:由外向内
- 从外部观察转向内心体悟
- 提出文章真正想讨论的问题

## 四、收束:余味
- 回到开头的意象,完成呼应
- 以一句开放式的话收尾,留下回响`;

    case "title":
      return `${firstSentence}
桂花落下的速度
一座城市的呼吸,一页未写完的信
为什么秋天适合写作:关于安静的三种解释
风把心事吹成了落叶`;

    case "compose":
      return `# ${text.slice(0, 18)}

人们谈论${option || "文章"}的时候,常常忽略一个最朴素的事实:好的文字,从来不是凭空生长出来的,它需要一个真实的起点。

${text},正是这样一个起点。它看似寻常,却像一枚投入湖面的石子——涟漪荡开之后,我们才发现水面之下,藏着远比想象中丰富的东西。

## 从一个观察说起

不妨先从身边的细节看起。那些被我们匆匆略过的日常——清晨的光线、街角的对话、深夜亮着的一盏窗——其实都在以各自的方式,回应着这个主题。观察得越细,越能体会其中的分量。

## 更深的一层

如果把视线再放远一些,就会看到:个体的经验,往往与更大的时代背景相互缠绕。我们今天讨论它,不只是为了得出一个结论,更是为了在众声喧哗中,确认自己的位置与判断。

这需要诚实——对事实诚实,也对自己的感受诚实。

## 结语

回到起点。${text}也许没有标准答案,但思考本身就是一种回答。愿每一次落笔,都比上一次更接近真实。

(演示稿 · 接入真实后端后将根据你的主题完整创作)`;

    case "custom":
      return applyRules(text, POLISH_RULES) + (instruction ? `\n\n〔演示模式:已按「${instruction}」示意处理;接入真实后端后将严格执行指令〕` : "");

    default:
      return applyRules(text, POLISH_RULES);
  }
}

async function* mockStream(payload, signal) {
  const result = buildMockResult(payload);
  await sleep(450 + Math.random() * 350); // 模拟"思考"
  let i = 0;
  while (i < result.length) {
    if (signal.aborted) return;
    const step = 2 + Math.floor(Math.random() * 5);
    yield result.slice(i, i + step);
    i += step;
    await sleep(14 + Math.random() * 28);
  }
}

/* ============ AI 请求与结果面板 ============ */

const ACTION_LABELS = {
  continue: "续写", polish: "润色", expand: "扩写", condense: "精简",
  proofread: "校对", translate: "翻译", tone: "改语气", summarize: "摘要",
  outline: "大纲", compose: "AI 创作", title: "拟标题", custom: "自定义指令",
};

const DIFF_ACTIONS = new Set(["polish", "expand", "condense", "proofread", "tone", "custom"]);

let controller = null;
let lastResult = "";
let lastTarget = null;
let lastSource = "";
let lastAction = "";

function setBusy(busy) {
  document.querySelectorAll(".tool-btn").forEach((b) => (b.disabled = busy));
  els.btnStop.hidden = !busy;
  els.aiPane.classList.toggle("streaming", busy);
}

function openAiPane() {
  els.aiPane.classList.add("open");
  els.aiPane.setAttribute("aria-hidden", "false");
}

function closeAiPane() {
  if (controller) controller.abort();
  els.aiPane.classList.remove("open");
  els.aiPane.setAttribute("aria-hidden", "true");
}

async function runAI(payload) {
  const { action, text, target = null } = payload;
  if (!text.trim()) {
    toast("请先输入内容,或选中一段文字");
    return;
  }

  if (controller) controller.abort();
  controller = new AbortController();
  const { signal } = controller;

  lastResult = "";
  lastTarget = target;
  lastSource = text;
  lastAction = action;

  openAiPane();
  els.aiPaneTitle.textContent = ACTION_LABELS[action] || "AI 结果";
  els.aiOutput.innerHTML = '<span class="cursor"></span>';
  els.aiPaneFoot.hidden = true;
  els.aiTabs.hidden = true;
  switchAiTab("result");
  setBusy(true);

  try {
    const stream = backendMode === "live" ? realStream(payload, signal) : mockStream(payload, signal);
    for await (const delta of stream) {
      lastResult += delta;
      renderOutput(lastResult, true);
    }
    renderOutput(lastResult, false);
    if (lastResult.trim()) {
      els.aiPaneFoot.hidden = false;
      if (DIFF_ACTIONS.has(action)) els.aiTabs.hidden = false;
    }
  } catch (err) {
    if (err.name === "AbortError") {
      if (lastResult.trim()) {
        renderOutput(lastResult, false);
        els.aiPaneFoot.hidden = false;
      }
    } else {
      els.aiOutput.innerHTML = '<div class="ai-error"></div>';
      els.aiOutput.querySelector(".ai-error").textContent = `⚠ ${err.message}`;
    }
  } finally {
    setBusy(false);
    controller = null;
  }
}

function renderOutput(text, streaming) {
  els.aiOutput.textContent = text;
  if (streaming) {
    const cursor = document.createElement("span");
    cursor.className = "cursor";
    els.aiOutput.appendChild(cursor);
    els.aiOutput.scrollTop = els.aiOutput.scrollHeight;
  }
}

/* 工具栏动作 */
document.querySelectorAll(".tool-btn[data-action]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const action = btn.dataset.action;
    const sel = getSelection();
    const full = els.content.value;
    const text = sel ? sel.text : full;

    let option = "";
    if (action === "translate") option = $("#translate-lang").value;
    if (action === "tone") option = $("#tone-style").value;

    runAI({
      action,
      text,
      option,
      target: sel ? { start: sel.start, end: sel.end } : null,
      context: sel ? full : "",
    });
  });
});

/* AI 创作对话框 */
$("#btn-compose").addEventListener("click", () => els.composeDialog.showModal());
$("#btn-compose-cancel").addEventListener("click", () => els.composeDialog.close());

$("#compose-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const topic = $("#compose-topic").value.trim();
  if (!topic) return;
  els.composeDialog.close();
  runAI({
    action: "compose",
    text: topic,
    option: $("#compose-genre").value,
    instruction: `篇幅:${$("#compose-length").value};语气:${$("#compose-tone").value}。`,
    target: null,
  });
});

/* 结果应用 */
function applyResult(mode) {
  const doc = activeDoc();
  const result = lastResult.trim();
  if (!result) return;

  if (doc.content.trim()) {
    snapshot(`应用「${ACTION_LABELS[lastAction] || "AI"}」前`);
  }

  if (mode === "replace") {
    if (lastTarget) {
      doc.content = doc.content.slice(0, lastTarget.start) + result + doc.content.slice(lastTarget.end);
    } else {
      doc.content = result;
    }
  } else if (mode === "insert") {
    const pos = els.content.selectionStart ?? doc.content.length;
    doc.content = doc.content.slice(0, pos) + result + doc.content.slice(pos);
  } else if (mode === "append") {
    doc.content = doc.content ? `${doc.content}\n\n${result}` : result;
  }

  els.content.value = doc.content;
  touchDoc();
  closeAiPane();
  toast("已应用到文档");
}

$("#btn-ai-replace").addEventListener("click", () => applyResult("replace"));
$("#btn-ai-insert").addEventListener("click", () => applyResult("insert"));
$("#btn-ai-append").addEventListener("click", () => applyResult("append"));
$("#btn-ai-copy").addEventListener("click", async () => {
  await navigator.clipboard.writeText(lastResult);
  toast("已复制到剪贴板");
});

$("#btn-ai-close").addEventListener("click", closeAiPane);
els.btnStop.addEventListener("click", () => controller?.abort());

/* ============ Diff 对比 ============ */

function tokenize(s) {
  return s.match(/[一-鿿]|[a-zA-Z0-9]+|\s+|./g) || [];
}

function computeDiff(a, b) {
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (ta.length * tb.length > 4_000_000) return null;

  const m = ta.length, n = tb.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = ta[i] === tb[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  const ops = [];
  const push = (type, text) => {
    if (ops.length && ops[ops.length - 1].type === type) ops[ops.length - 1].text += text;
    else ops.push({ type, text });
  };
  let i = 0, j = 0;
  while (i < m && j < n) {
    if (ta[i] === tb[j]) { push("same", ta[i]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { push("del", ta[i]); i++; }
    else { push("ins", tb[j]); j++; }
  }
  while (i < m) push("del", ta[i++]);
  while (j < n) push("ins", tb[j++]);
  return ops;
}

let diffRendered = false;

function renderDiff() {
  const ops = computeDiff(lastSource, lastResult);
  if (!ops) {
    els.aiDiff.innerHTML = '<div class="ai-error">文本过长,无法生成对比视图。</div>';
    return;
  }
  els.aiDiff.innerHTML = "";
  for (const op of ops) {
    const node =
      op.type === "del" ? document.createElement("del")
      : op.type === "ins" ? document.createElement("ins")
      : document.createElement("span");
    node.textContent = op.text;
    els.aiDiff.appendChild(node);
  }
}

function switchAiTab(tab) {
  document.querySelectorAll(".ai-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  els.aiOutput.hidden = tab !== "result";
  els.aiDiff.hidden = tab !== "diff";
  if (tab === "diff" && !diffRendered) {
    renderDiff();
    diffRendered = true;
  }
  if (tab === "result") diffRendered = false;
}

document.querySelectorAll(".ai-tab").forEach((btn) => {
  btn.addEventListener("click", () => switchAiTab(btn.dataset.tab));
});

/* ============ Markdown 渲染与预览 ============ */

function escapeHtml(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function mdInline(s) {
  return s
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\*([^*]+)\*/g, "<em>$1</em>")
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
}

function mdToHtml(text) {
  const lines = escapeHtml(text).split("\n");
  const out = [];
  let inCode = false;
  let listType = null;
  let para = [];

  const flushPara = () => {
    if (para.length) {
      out.push(`<p>${mdInline(para.join("<br>"))}</p>`);
      para = [];
    }
  };
  const closeList = () => {
    if (listType) {
      out.push(`</${listType}>`);
      listType = null;
    }
  };

  for (const line of lines) {
    if (line.startsWith("```")) {
      flushPara(); closeList();
      out.push(inCode ? "</code></pre>" : "<pre><code>");
      inCode = !inCode;
      continue;
    }
    if (inCode) { out.push(line); continue; }

    const h = line.match(/^(#{1,4})\s+(.*)/);
    const ul = line.match(/^\s*[-*]\s+(.*)/);
    const ol = line.match(/^\s*\d+[.、]\s+(.*)/);

    if (h) {
      flushPara(); closeList();
      out.push(`<h${h[1].length}>${mdInline(h[2])}</h${h[1].length}>`);
    } else if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) {
      flushPara(); closeList();
      out.push("<hr>");
    } else if (line.startsWith("&gt;")) {
      flushPara(); closeList();
      out.push(`<blockquote>${mdInline(line.replace(/^&gt;\s?/, ""))}</blockquote>`);
    } else if (ul || ol) {
      flushPara();
      const type = ul ? "ul" : "ol";
      if (listType !== type) { closeList(); out.push(`<${type}>`); listType = type; }
      out.push(`<li>${mdInline((ul || ol)[1])}</li>`);
    } else if (!line.trim()) {
      flushPara(); closeList();
    } else {
      para.push(line);
    }
  }
  flushPara(); closeList();
  if (inCode) out.push("</code></pre>");
  return out.join("\n");
}

const previewBtn = $("#btn-preview");
const previewEl = $("#doc-preview");

function exitPreview() {
  previewEl.hidden = true;
  els.content.hidden = false;
  previewBtn.classList.remove("active");
}

previewBtn.addEventListener("click", () => {
  if (previewEl.hidden) {
    previewEl.innerHTML = mdToHtml(els.content.value) || '<p style="color:var(--ink-faint)">(空文档)</p>';
    previewEl.hidden = false;
    els.content.hidden = true;
    previewBtn.classList.add("active");
  } else {
    exitPreview();
  }
});

/* ============ 导出 ============ */

const exportMenu = $("#export-menu");

$("#btn-export").addEventListener("click", (e) => {
  e.stopPropagation();
  exportMenu.hidden = !exportMenu.hidden;
});

document.addEventListener("click", () => (exportMenu.hidden = true));

function download(filename, content, mime) {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

exportMenu.addEventListener("click", (e) => {
  const mode = e.target.closest("[data-export]")?.dataset.export;
  if (!mode) return;
  const doc = activeDoc();
  const name = (doc.title || "无标题文档").replace(/[\\/:*?"<>|]/g, "_");

  if (mode === "md") {
    download(`${name}.md`, doc.title ? `# ${doc.title}\n\n${doc.content}` : doc.content, "text/markdown");
    toast("已导出 Markdown");
  } else if (mode === "txt") {
    download(`${name}.txt`, doc.title ? `${doc.title}\n\n${doc.content}` : doc.content, "text/plain");
    toast("已导出纯文本");
  } else if (mode === "print") {
    const area = $("#print-area");
    area.innerHTML = `<h1 class="print-title">${escapeHtml(doc.title || "无标题文档")}</h1>${mdToHtml(doc.content)}`;
    window.print();
  }
  exportMenu.hidden = true;
});

/* ============ 版本快照 ============ */

const MAX_VERSIONS = 20;

function snapshot(label) {
  const doc = activeDoc();
  doc.versions ||= [];
  if (doc.versions[0]?.content === doc.content) return;
  doc.versions.unshift({ ts: Date.now(), label, content: doc.content });
  if (doc.versions.length > MAX_VERSIONS) doc.versions.length = MAX_VERSIONS;
  persist();
}

function renderVersions() {
  const doc = activeDoc();
  const list = $("#version-list");
  const versions = doc.versions || [];
  if (versions.length === 0) {
    list.innerHTML = '<div class="version-empty">暂无版本快照</div>';
    return;
  }
  list.innerHTML = "";
  versions.forEach((v, i) => {
    const item = document.createElement("div");
    item.className = "version-item";
    const time = new Date(v.ts).toLocaleString("zh-CN", { hour12: false });
    item.innerHTML = `
      <div class="version-item-meta">
        <span class="version-item-label"></span>
        <span class="version-item-info">${time} · ${v.content.replace(/\s/g, "").length} 字</span>
      </div>
      <button class="btn btn-sm" data-restore="${i}">恢复</button>`;
    item.querySelector(".version-item-label").textContent = v.label || "手动保存";
    list.appendChild(item);
  });
}

$("#btn-versions").addEventListener("click", () => {
  renderVersions();
  $("#versions-dialog").showModal();
});

$("#btn-versions-close").addEventListener("click", () => $("#versions-dialog").close());

$("#btn-version-save").addEventListener("click", () => {
  snapshot("手动保存");
  renderVersions();
  toast("已保存版本");
});

$("#version-list").addEventListener("click", async (e) => {
  const idx = e.target.dataset.restore;
  if (idx === undefined) return;
  const doc = activeDoc();
  const version = doc.versions[Number(idx)];
  $("#versions-dialog").close();
  const ok = await confirmDialog(
    "恢复版本",
    `恢复到「${version.label}」(${new Date(version.ts).toLocaleString("zh-CN", { hour12: false })})?当前内容会先自动保存为快照。`
  );
  if (!ok) return;
  snapshot("恢复前的内容");
  doc.content = version.content;
  els.content.value = doc.content;
  touchDoc();
  toast("已恢复版本");
});

/* ============ 深色模式 ============ */

const THEME_KEY = "paper-writer/theme";

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(THEME_KEY, theme);
}

$("#btn-theme").addEventListener("click", () => {
  applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
});

applyTheme(localStorage.getItem(THEME_KEY) || "light");

/* ============ 快捷键 ============ */

document.addEventListener("keydown", (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key === "Enter") {
    e.preventDefault();
    document.querySelector('.tool-btn[data-action="continue"]').click();
  }
  if (e.key === "Escape") {
    els.selectionBar.hidden = true;
    if (els.aiPane.classList.contains("open") && !controller) closeAiPane();
  }
});

/* ============ 启动 ============ */

loadDocs();
switchDoc(activeId);
detectBackend();
