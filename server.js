import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";

// 本地开发时从 .env 读取 ANTHROPIC_API_KEY(文件不存在则忽略)
try {
  process.loadEnvFile(path.join(path.dirname(fileURLToPath(import.meta.url)), ".env"));
} catch {
  /* .env 不存在时使用进程环境变量 */
}

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = process.env.PORT || 3000;
const MODEL = process.env.CLAUDE_MODEL || "claude-opus-4-8";

const app = express();
app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(__dirname, "public")));

const client = new Anthropic();

const BASE_SYSTEM = `你是一位资深的中文写作助手,服务于一个专业写作应用。你的文字功底深厚,能够驾驭多种文体与语气。

通用规则:
- 直接输出结果正文,不要任何开场白、解释或结尾客套(如"好的""以下是""希望对你有帮助")。
- 保持与原文一致的语言:中文内容用中文回应,英文内容用英文回应(翻译任务除外)。
- 保留原文中的 Markdown 标记、段落结构与专有名词,除非任务要求改变。
- 输出格式干净,可直接放回编辑器使用。`;

// 各项写作动作的指令模板。{instruction} 为用户附加要求,{option} 为面板选项。
const ACTIONS = {
  continue: {
    task: "续写下面的文字。延续原文的语气、视角、文风与节奏,衔接自然,不要重复已有内容。续写 2~4 个段落。",
    input: (text) => `【待续写的文字】\n${text}`,
  },
  polish: {
    task: "润色下面的文字:修正语病、改善用词、理顺逻辑、提升表达质感,但保留作者本来的意思、信息量与篇幅。输出润色后的全文。",
    input: (text) => `【待润色的文字】\n${text}`,
  },
  expand: {
    task: "扩写下面的文字:补充细节、例证与铺陈,使内容更充实饱满,篇幅约为原文的 1.5~2 倍。保持原意与文风。输出扩写后的全文。",
    input: (text) => `【待扩写的文字】\n${text}`,
  },
  condense: {
    task: "精简下面的文字:删除冗余、合并重复表达,保留全部关键信息与原文风格,篇幅压缩到原文的一半左右。输出精简后的全文。",
    input: (text) => `【待精简的文字】\n${text}`,
  },
  proofread: {
    task: "校对下面的文字:修正错别字、标点误用、语法错误与搭配不当。除错误之外,不改动作者的措辞与风格。输出校对后的全文。",
    input: (text) => `【待校对的文字】\n${text}`,
  },
  translate: {
    task: "将下面的文字翻译成{option}。译文要地道、流畅、符合目标语言的表达习惯,专有名词处理得当。只输出译文。",
    input: (text) => `【待翻译的文字】\n${text}`,
  },
  tone: {
    task: "将下面的文字改写为「{option}」的语气与风格,保留原意与信息量。输出改写后的全文。",
    input: (text) => `【待改写的文字】\n${text}`,
  },
  summarize: {
    task: "为下面的文字写一段摘要:提炼核心观点与关键信息,150 字以内,语言凝练。",
    input: (text) => `【待总结的文字】\n${text}`,
  },
  outline: {
    task: "为下面的主题或草稿生成一份结构化写作大纲,使用 Markdown 多级标题与要点列表,包含每部分的写作要点提示。",
    input: (text) => `【主题或草稿】\n${text}`,
  },
  compose: {
    task: "根据写作需求创作一篇完整的{option}。结构完整、观点清晰、文笔出色,适当使用 Markdown 标题与段落组织内容。",
    input: (text) => `【写作需求】\n${text}`,
  },
  title: {
    task: "为下面的文字拟 5 个备选标题,风格各异(凝练型、悬念型、观点型、数字型、文艺型),每行一个,不加序号以外的任何说明。",
    input: (text) => `【正文】\n${text}`,
  },
  custom: {
    task: "按照用户的要求处理下面的文字,只输出处理结果。",
    input: (text) => `【原文】\n${text}`,
  },
};

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    model: MODEL,
    keyConfigured: Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN),
  });
});

app.post("/api/write", async (req, res) => {
  const { action, text = "", instruction = "", option = "", context = "" } = req.body || {};
  const spec = ACTIONS[action];

  if (!spec) {
    return res.status(400).json({ error: `未知的操作类型:${action}` });
  }
  if (!text.trim()) {
    return res.status(400).json({ error: "内容为空,请先输入或选中文字。" });
  }
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
    return res.status(503).json({ error: "服务端未配置 API Key:请复制 .env.example 为 .env 并填入 ANTHROPIC_API_KEY,然后重启服务。" });
  }

  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  let task = spec.task.replaceAll("{option}", option || "");
  if (instruction.trim()) {
    task += `\n\n用户的附加要求(优先遵循):${instruction.trim()}`;
  }

  const parts = [`【任务】\n${task}`];
  if (context.trim()) {
    parts.push(`【全文上下文(仅供参考,不需要处理)】\n${context.trim().slice(0, 20000)}`);
  }
  parts.push(spec.input(text));

  try {
    const stream = client.messages.stream({
      model: MODEL,
      max_tokens: 64000,
      thinking: { type: "adaptive" },
      system: [{ type: "text", text: BASE_SYSTEM, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: parts.join("\n\n") }],
    });

    req.on("close", () => stream.abort());

    stream.on("text", (delta) => send("delta", { text: delta }));

    const final = await stream.finalMessage();
    send("done", {
      stopReason: final.stop_reason,
      usage: { input: final.usage.input_tokens, output: final.usage.output_tokens },
    });
  } catch (err) {
    if (err instanceof Anthropic.APIUserAbortError) {
      // 客户端主动断开,无需响应
    } else if (err instanceof Anthropic.AuthenticationError) {
      send("error", { message: "API Key 无效或未配置,请在 .env 中设置 ANTHROPIC_API_KEY。" });
    } else if (err instanceof Anthropic.RateLimitError) {
      send("error", { message: "请求过于频繁,请稍后重试。" });
    } else if (err instanceof Anthropic.APIError) {
      send("error", { message: `API 错误(${err.status}):${err.message}` });
    } else {
      console.error(err);
      send("error", { message: "服务异常,请稍后重试。" });
    }
  } finally {
    res.end();
  }
});

app.listen(PORT, () => {
  console.log(`✒️  paper-writer 已启动:http://localhost:${PORT}`);
  if (!process.env.ANTHROPIC_API_KEY && !process.env.ANTHROPIC_AUTH_TOKEN) {
    console.warn("⚠️  未检测到 ANTHROPIC_API_KEY,AI 功能不可用。请复制 .env.example 为 .env 并填入密钥。");
  }
});
