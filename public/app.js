/* 砚台 · AI 写作工坊 — 前端逻辑
   文档保存在 localStorage;AI 请求走 /api/write 的 SSE 流。 */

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
  aiPane: $("#ai-pane"),
  aiPaneTitle: $("#ai-pane-title"),
  aiOutput: $("#ai-output"),
  aiPaneFoot: $("#ai-pane-foot"),
  btnStop: $("#btn-ai-stop"),
  composeDialog: $("#compose-dialog"),
  selectionBar: $("#selection-bar"),
  customInstruction: $("#custom-instruction"),
};

/* ===== 文档存储 ===== */

const STORE_KEY = "paper-writer/docs";
const ACTIVE_KEY = "paper-writer/active";

let docs = [];
let activeId = null;

function loadDocs() {
  try {
    docs = JSON.parse(localStorage.getItem(STORE_KEY)) || [];
  } catch {
    docs = [];
  }
  if (docs.length === 0) {
    docs = [newDoc()];
  }
  activeId = localStorage.getItem(ACTIVE_KEY);
  if (!docs.some((d) => d.id === activeId)) activeId = docs[0].id;
}

function newDoc() {
  return {
    id: `doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title: "",
    content: "",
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

/* ===== 文档列表渲染 ===== */

function renderDocList() {
  els.docList.innerHTML = "";
  const sorted = [...docs].sort((a, b) => b.updatedAt - a.updatedAt);
  for (const doc of sorted) {
    const item = document.createElement("div");
    item.className = "doc-item" + (doc.id === activeId ? " active" : "");
    item.innerHTML = `
      <span class="doc-item-title"></span>
      <button class="doc-item-del" title="删除文档">删</button>`;
    item.querySelector(".doc-item-title").textContent = doc.title || "无标题文档";
    item.addEventListener("click", () => switchDoc(doc.id));
    item.querySelector(".doc-item-del").addEventListener("click", (e) => {
      e.stopPropagation();
      deleteDoc(doc.id);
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
  const doc = docs.find((d) => d.id === id);
  if (!confirm(`删除文档「${doc?.title || "无标题文档"}」?此操作不可恢复。`)) return;
  docs = docs.filter((d) => d.id !== id);
  if (docs.length === 0) docs = [newDoc()];
  if (activeId === id) activeId = docs[0].id;
  switchDoc(activeId);
}

/* ===== 编辑器 ===== */

function updateWordCount() {
  const text = els.content.value;
  const len = text.replace(/\s/g, "").length;
  const paras = text.split(/\n\s*\n/).filter((p) => p.trim()).length;
  const minutes = Math.max(1, Math.round(len / 400)); // 中文阅读约 400 字/分钟
  els.wordCount.textContent = len
    ? `${len} 字 · ${paras} 段 · 约 ${minutes} 分钟读完`
    : "0 字";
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

/* ===== 选区处理 ===== */

function getSelection() {
  const { selectionStart: start, selectionEnd: end } = els.content;
  if (start === end) return null;
  return { start, end, text: els.content.value.slice(start, end) };
}

function updateSelectionHint() {
  const sel = getSelection();
  els.selectionHint.textContent = sel
    ? `已选中 ${sel.text.replace(/\s/g, "").length} 字 — AI 工具将作用于选中部分`
    : "";
}

document.addEventListener("selectionchange", () => {
  if (document.activeElement === els.content) updateSelectionHint();
});

/* 选中文字后显示自定义指令浮层 */
els.content.addEventListener("mouseup", () => {
  setTimeout(() => {
    const sel = getSelection();
    if (sel && sel.text.trim().length >= 2) {
      const rect = els.content.getBoundingClientRect();
      els.selectionBar.hidden = false;
      const barWidth = els.selectionBar.offsetWidth || 380;
      els.selectionBar.style.left = `${Math.max(12, Math.min(rect.left + 40, window.innerWidth - barWidth - 12))}px`;
      els.selectionBar.style.top = `${rect.top + 8}px`;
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

/* ===== AI 请求(SSE 流式) ===== */

const ACTION_LABELS = {
  continue: "续写",
  polish: "润色",
  expand: "扩写",
  condense: "精简",
  proofread: "校对",
  translate: "翻译",
  tone: "改语气",
  summarize: "摘要",
  outline: "大纲",
  compose: "AI 创作",
  title: "拟标题",
  custom: "自定义指令",
};

let controller = null;     // 当前请求的 AbortController
let lastResult = "";       // 最近一次完整生成结果
let lastTarget = null;     // 结果应用目标:{start,end} 或 null(全文)
let lastSource = "";       // 本次处理的原文(用于 Diff 对比)
let lastAction = "";       // 本次动作类型

// 这些动作的结果是"原文的改写",适合展示 Diff 对比
const DIFF_ACTIONS = new Set(["polish", "expand", "condense", "proofread", "tone", "custom"]);

function setBusy(busy) {
  document.querySelectorAll(".tool-btn").forEach((b) => (b.disabled = busy));
  els.btnStop.hidden = !busy;
  els.aiPane.classList.toggle("streaming", busy);
}

async function runAI({ action, text, option = "", instruction = "", target = null, context = "" }) {
  if (controller) controller.abort();
  controller = new AbortController();

  lastResult = "";
  lastTarget = target;
  lastSource = text;
  lastAction = action;
  els.aiPane.hidden = false;
  els.aiPaneTitle.textContent = ACTION_LABELS[action] || "AI 结果";
  els.aiOutput.innerHTML = '<span class="cursor"></span>';
  els.aiPaneFoot.hidden = true;
  switchAiTab("result");
  $("#ai-tabs").hidden = true;
  setBusy(true);

  try {
    const res = await fetch("/api/write", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, text, option, instruction, context }),
      signal: controller.signal,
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

      // 解析 SSE:事件之间以空行分隔
      const chunks = buffer.split("\n\n");
      buffer = chunks.pop();
      for (const chunk of chunks) {
        const eventMatch = chunk.match(/^event: (.+)$/m);
        const dataMatch = chunk.match(/^data: (.+)$/m);
        if (!eventMatch || !dataMatch) continue;
        const data = JSON.parse(dataMatch[1]);

        if (eventMatch[1] === "delta") {
          lastResult += data.text;
          renderOutput(lastResult, true);
        } else if (eventMatch[1] === "error") {
          throw new Error(data.message);
        }
      }
    }

    renderOutput(lastResult, false);
    if (lastResult.trim()) {
      els.aiPaneFoot.hidden = false;
      if (DIFF_ACTIONS.has(action)) $("#ai-tabs").hidden = false;
    }
  } catch (err) {
    if (err.name !== "AbortError") {
      els.aiOutput.innerHTML = `<div class="ai-error"></div>`;
      els.aiOutput.querySelector(".ai-error").textContent = `⚠ ${err.message}`;
    } else if (lastResult.trim()) {
      renderOutput(lastResult, false);
      els.aiPaneFoot.hidden = false;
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

/* ===== 工具栏动作 ===== */

document.querySelectorAll(".tool-btn[data-action]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const action = btn.dataset.action;
    const sel = getSelection();
    const full = els.content.value;

    // 大纲/拟标题/摘要默认作用于全文;其余优先作用于选区
    const text = sel ? sel.text : full;
    if (!text.trim()) {
      alert("请先输入内容,或选中一段文字。");
      return;
    }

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

/* 自定义指令 */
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

/* ===== AI 创作对话框 ===== */

$("#btn-compose").addEventListener("click", () => els.composeDialog.showModal());
$("#btn-compose-cancel").addEventListener("click", () => els.composeDialog.close());

$("#compose-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const topic = $("#compose-topic").value.trim();
  if (!topic) return;
  const genre = $("#compose-genre").value;
  const length = $("#compose-length").value;
  const tone = $("#compose-tone").value;
  els.composeDialog.close();
  runAI({
    action: "compose",
    text: topic,
    option: genre,
    instruction: `篇幅:${length};语气:${tone}。`,
    target: null,
  });
});

/* ===== 结果应用 ===== */

function applyResult(mode) {
  const doc = activeDoc();
  const result = lastResult.trim();
  if (!result) return;

  // 应用前自动保存快照,便于回退
  if (doc.content.trim()) {
    snapshot(`应用「${ACTION_LABELS[lastAction] || "AI"}」前`);
  }

  if (mode === "replace") {
    if (lastTarget) {
      doc.content =
        doc.content.slice(0, lastTarget.start) + result + doc.content.slice(lastTarget.end);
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
}

$("#btn-ai-replace").addEventListener("click", () => applyResult("replace"));
$("#btn-ai-insert").addEventListener("click", () => applyResult("insert"));
$("#btn-ai-append").addEventListener("click", () => applyResult("append"));
$("#btn-ai-copy").addEventListener("click", async () => {
  await navigator.clipboard.writeText(lastResult);
  $("#btn-ai-copy").textContent = "已复制 ✓";
  setTimeout(() => ($("#btn-ai-copy").textContent = "复制"), 1200);
});

function closeAiPane() {
  if (controller) controller.abort();
  els.aiPane.hidden = true;
}

$("#btn-ai-close").addEventListener("click", closeAiPane);
els.btnStop.addEventListener("click", () => controller?.abort());

/* ===== 快捷键 ===== */

document.addEventListener("keydown", (e) => {
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key === "Enter") {
    e.preventDefault();
    document.querySelector('.tool-btn[data-action="continue"]').click();
  }
  if (e.key === "Escape" && !els.aiPane.hidden && !controller) {
    closeAiPane();
  }
});

/* ===== 深色模式 ===== */

const THEME_KEY = "paper-writer/theme";

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(THEME_KEY, theme);
}

$("#btn-theme").addEventListener("click", () => {
  applyTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark");
});

applyTheme(localStorage.getItem(THEME_KEY) || "light");

/* ===== Markdown 渲染(轻量实现,够用即可) ===== */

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
  let listType = null; // "ul" | "ol"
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
      flushPara();
      closeList();
      out.push(inCode ? "</code></pre>" : "<pre><code>");
      inCode = !inCode;
      continue;
    }
    if (inCode) {
      out.push(line);
      continue;
    }

    const h = line.match(/^(#{1,4})\s+(.*)/);
    const ul = line.match(/^\s*[-*]\s+(.*)/);
    const ol = line.match(/^\s*\d+[.、]\s+(.*)/);

    if (h) {
      flushPara();
      closeList();
      out.push(`<h${h[1].length}>${mdInline(h[2])}</h${h[1].length}>`);
    } else if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) {
      flushPara();
      closeList();
      out.push("<hr>");
    } else if (line.startsWith("&gt;")) {
      flushPara();
      closeList();
      out.push(`<blockquote>${mdInline(line.replace(/^&gt;\s?/, ""))}</blockquote>`);
    } else if (ul || ol) {
      flushPara();
      const type = ul ? "ul" : "ol";
      if (listType !== type) {
        closeList();
        out.push(`<${type}>`);
        listType = type;
      }
      out.push(`<li>${mdInline((ul || ol)[1])}</li>`);
    } else if (!line.trim()) {
      flushPara();
      closeList();
    } else {
      para.push(line);
    }
  }
  flushPara();
  closeList();
  if (inCode) out.push("</code></pre>");
  return out.join("\n");
}

/* ===== Markdown 预览 ===== */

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

/* ===== 导出 ===== */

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
  const mode = e.target.dataset.export;
  if (!mode) return;
  const doc = activeDoc();
  const name = (doc.title || "无标题文档").replace(/[\\/:*?"<>|]/g, "_");

  if (mode === "md") {
    const body = doc.title ? `# ${doc.title}\n\n${doc.content}` : doc.content;
    download(`${name}.md`, body, "text/markdown");
  } else if (mode === "txt") {
    const body = doc.title ? `${doc.title}\n\n${doc.content}` : doc.content;
    download(`${name}.txt`, body, "text/plain");
  } else if (mode === "print") {
    const area = $("#print-area");
    area.innerHTML = `<h1 class="print-title">${escapeHtml(doc.title || "无标题文档")}</h1>${mdToHtml(doc.content)}`;
    window.print();
  }
  exportMenu.hidden = true;
});

/* ===== 版本快照 ===== */

const MAX_VERSIONS = 20;

function snapshot(label) {
  const doc = activeDoc();
  doc.versions ||= [];
  // 与最近一个快照内容相同则跳过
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
});

$("#version-list").addEventListener("click", (e) => {
  const idx = e.target.dataset.restore;
  if (idx === undefined) return;
  const doc = activeDoc();
  const version = doc.versions[Number(idx)];
  if (!confirm(`恢复到「${version.label}」(${new Date(version.ts).toLocaleString("zh-CN", { hour12: false })})?\n当前内容会先自动保存为快照。`)) return;
  snapshot("恢复前的内容");
  doc.content = version.content;
  els.content.value = doc.content;
  touchDoc();
  $("#versions-dialog").close();
});

/* ===== Diff 对比视图 ===== */

function tokenize(s) {
  // 中文按字、英文数字按词、空白与标点单独成段
  return s.match(/[一-鿿]|[a-zA-Z0-9]+|\s+|./g) || [];
}

function computeDiff(a, b) {
  const ta = tokenize(a);
  const tb = tokenize(b);
  if (ta.length * tb.length > 4_000_000) return null; // 文本过长,放弃对比

  // LCS 动态规划
  const m = ta.length, n = tb.length;
  const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = ta[i] === tb[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }

  // 回溯生成操作序列,合并相邻同类片段
  const ops = []; // {type: "same"|"del"|"ins", text}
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
  const diffEl = $("#ai-diff");
  const ops = computeDiff(lastSource, lastResult);
  if (!ops) {
    diffEl.innerHTML = '<div class="ai-error">文本过长,无法生成对比视图。</div>';
    return;
  }
  diffEl.innerHTML = "";
  for (const op of ops) {
    const node =
      op.type === "del" ? document.createElement("del")
      : op.type === "ins" ? document.createElement("ins")
      : document.createElement("span");
    node.textContent = op.text;
    diffEl.appendChild(node);
  }
}

function switchAiTab(tab) {
  document.querySelectorAll(".ai-tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  $("#ai-output").hidden = tab !== "result";
  $("#ai-diff").hidden = tab !== "diff";
  if (tab === "diff" && !diffRendered) {
    renderDiff();
    diffRendered = true;
  }
  if (tab === "result") diffRendered = false; // 结果可能更新,下次切换重新计算
}

document.querySelectorAll(".ai-tab").forEach((btn) => {
  btn.addEventListener("click", () => switchAiTab(btn.dataset.tab));
});

/* ===== 服务状态 ===== */

async function checkHealth() {
  try {
    const res = await fetch("/api/health");
    const data = await res.json();
    if (data.keyConfigured) {
      els.keyStatus.textContent = `● 服务正常 · ${data.model}`;
      els.keyStatus.className = "key-status ok";
    } else {
      els.keyStatus.textContent = "● 未配置 API Key,AI 功能不可用";
      els.keyStatus.className = "key-status bad";
    }
  } catch {
    els.keyStatus.textContent = "● 无法连接服务";
    els.keyStatus.className = "key-status bad";
  }
}

/* ===== 启动 ===== */

loadDocs();
switchDoc(activeId);
checkHealth();
