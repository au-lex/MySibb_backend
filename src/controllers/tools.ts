import { Response } from "express";
import { z } from "zod";
import { AuthRequest } from "../middleware/auth";
import { asyncHandler, HttpError } from "../middleware/errors";
import { HistoryModel, ToolKey, TOOLS } from "../models/History";
import { UserModel } from "../models/User";
import * as ai from "../services/ai";
import { assertQuota, consumeQuota, usageOf } from "../services/quota";
import { notify } from "../services/notify";
import { extractText } from "../services/extract";

const MAX_HISTORY = 50;
const preview = (s: string, max = 60) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : t.slice(0, max).trimEnd() + "…";
};

const NOTE: Record<ToolKey, [string, string]> = {
  plagiarism: ["Plagiarism check complete", "Your originality report is ready. Tap to view it."],
  paraphrase: ["Paraphrase ready", "Your rewritten text is ready."],
  grammar: ["Grammar check finished", "Your corrected text is ready."],
  essay: ["Essay is ready", "Your essay has finished generating."],
  poem: ["Poem is ready", "Your poem has finished generating."],
  summarize: ["Summary ready", "Your summary has been saved to history."],
  aicheck: ["AI check complete", "Your AI content report is ready. Tap to view it."],
  snap: ["Snap solved", "Your solution is ready."],
};

async function run<T>(
  req: AuthRequest,
  res: Response,
  tool: ToolKey,
  title: string,
  exec: () => Promise<{ data: T; output: string }>
) {
  assertQuota(req.user);
  const { data, output } = await exec();
  await consumeQuota(req.user);

  await HistoryModel.create({ user: req.userId, tool, title: preview(title) || tool, output });
  const stale = await HistoryModel.find({ user: req.userId, tool }).sort({ createdAt: -1 }).skip(MAX_HISTORY).select("_id");
  if (stale.length) await HistoryModel.deleteMany({ _id: { $in: stale.map((d) => d._id) } });

  const [t, b] = NOTE[tool];
  void notify({ user: req.userId, type: "tool", tool, title: t, body: b });

  const fresh = await UserModel.findById(req.userId);
  res.json({ success: true, data, usage: usageOf(fresh ?? req.user) });
}

const text = z.string().trim().min(1, "Text is required").max(60000, "Text is too long");

// Text from an uploaded document (multipart field "file"), or "" when none was sent.
const fileText = async (req: AuthRequest) =>
  req.file ? extractText(req.file.buffer, req.file.mimetype, req.file.originalname) : "";

// Text to work on: the uploaded file if there is one, otherwise the pasted `text` field.
const inputText = async (req: AuthRequest) => text.parse((await fileText(req)) || req.body?.text);

// Optional reference material for generators (essay / poem).
const sourceText = async (req: AuthRequest) => (await fileText(req)).slice(0, 20000);

const aiCheckReport = (a: ai.AiCheckOut) => {
  let out = `AI content report\nAI-generated likelihood: ${a.aiPercent}%\nHuman-written likelihood: ${a.humanPercent}%\nVerdict: ${a.verdict}`;
  if (a.summary) out += `\n\n${a.summary}`;
  if (a.flagged.length) {
    out += "\n\nPassages that read as AI-like:\n" + a.flagged.map((f, i) => `${i + 1}. "${f.snippet}"\n   ${f.reason}`).join("\n");
  }
  return out + "\n\nNote: AI detection is an estimate and can be wrong. Do not treat it as proof.";
};

// ---- reports (same text the Flutter models produce, stored as history output)
const grammarReport = (g: ai.GrammarOut) => {
  let out = `Corrected text:\n${g.corrected}`;
  if (g.issues.length) {
    out += `\n\nIssues (${g.issues.length}):\n` + g.issues.map((i) => `- ${i.original} -> ${i.suggestion} (${i.reason})`).join("\n");
  }
  return out;
};
const plagiarismReport = (p: ai.PlagiarismOut) => {
  let out = `Plagiarism report\nOriginality: ${p.originalPercent}%\nMatched: ${p.plagiarizedPercent}%`;
  if (!p.matches.length) return out + "\n\nNo matching sources found.";
  out += "\n\nMatched passages:\n" + p.matches.map((m, i) => `${i + 1}. "${m.snippet}"\n   ${m.source} (${m.similarity}% match)`).join("\n");
  return out;
};

export const doPlagiarism = asyncHandler(async (req: AuthRequest, res: Response) => {
  const t = await inputText(req);
  const wc = t.split(/\s+/).length;
  if (wc < 10) throw new HttpError(400, "Enter at least 10 words");
  if (wc > 5000) throw new HttpError(400, "Over the 5000 word limit. Trim your text.");
  await run(req, res, "plagiarism", t, async () => {
    const data = await ai.plagiarism(t);
    return { data, output: plagiarismReport(data) };
  });
});

export const doAiCheck = asyncHandler(async (req: AuthRequest, res: Response) => {
  const t = await inputText(req);
  const wc = t.split(/\s+/).length;
  if (wc < 30) throw new HttpError(400, "Enter at least 30 words for a reliable check");
  if (wc > 5000) throw new HttpError(400, "Over the 5000 word limit. Trim your text.");
  await run(req, res, "aicheck", t, async () => {
    const data = await ai.aiCheck(t);
    return { data, output: aiCheckReport(data) };
  });
});

export const doParaphrase = asyncHandler(async (req: AuthRequest, res: Response) => {
  const { mode } = z
    .object({ mode: z.enum(["Standard", "Fluent", "Formal", "Creative", "Shorten"]).default("Standard") })
    .parse(req.body ?? {});
  const t = await inputText(req);
  await run(req, res, "paraphrase", t, async () => {
    const out = await ai.paraphrase(t, mode);
    return { data: { text: out }, output: out };
  });
});

export const doGrammar = asyncHandler(async (req: AuthRequest, res: Response) => {
  const t = await inputText(req);
  await run(req, res, "grammar", t, async () => {
    const data = await ai.grammar(t);
    return { data, output: grammarReport(data) };
  });
});

export const doEssay = asyncHandler(async (req: AuthRequest, res: Response) => {
  const b = z
    .object({
      topic: z.string().trim().max(500).default(""),
      type: z.string().trim().min(1).max(40).default("Argumentative"),
      length: z.string().trim().max(40).default("Medium · 600"),
      tone: z.string().trim().max(40).default("Academic"),
    })
    .parse(req.body ?? {});
  const source = await sourceText(req);
  if (!source && b.topic.length < 3) throw new HttpError(400, "Enter a topic or upload a file");
  await run(req, res, "essay", b.topic || req.file?.originalname || "Essay", async () => {
    const out = await ai.essay({ ...b, source });
    return { data: { text: out }, output: out };
  });
});

export const doPoem = asyncHandler(async (req: AuthRequest, res: Response) => {
  const b = z
    .object({
      topic: z.string().trim().max(500).default(""),
      style: z.string().trim().min(1).max(40).default("Free verse"),
      mood: z.string().trim().min(1).max(40).default("Reflective"),
    })
    .parse(req.body ?? {});
  const source = await sourceText(req);
  if (!source && b.topic.length < 2) throw new HttpError(400, "Enter a topic or upload a file");
  await run(req, res, "poem", b.topic || req.file?.originalname || "Poem", async () => {
    const out = await ai.poem({ ...b, source });
    return { data: { text: out }, output: out };
  });
});

export const doSummarize = asyncHandler(async (req: AuthRequest, res: Response) => {
  const b = z
    .object({
      title: z.string().trim().max(200).default(""),
      author: z.string().trim().max(120).default(""),
      length: z.enum(["Brief", "Standard", "Detailed"]).default("Standard"),
      format: z.enum(["Paragraph", "Key takeaways", "Chapter by chapter"]).default("Key takeaways"),
      content: z.string().max(150000, "Content is too long. Send a shorter excerpt.").default(""),
    })
    .parse(req.body ?? {});
  const fromFile = await fileText(req);
  if (fromFile.length > 150000) throw new HttpError(400, "File is too long. Send a shorter excerpt.");
  const content = fromFile || b.content;
  if (!b.title && !content.trim()) throw new HttpError(400, "Enter a book title or provide the book text");
  await run(req, res, "summarize", b.title || content, async () => {
    const out = await ai.summarize({ ...b, content });
    return { data: { text: out }, output: out };
  });
});

// Turns an uploaded document into text so the app can drop it into any input box. No quota used.
export const extractFile = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (!req.file) throw new HttpError(400, "Attach a file in the 'file' field");
  const t = await extractText(req.file.buffer, req.file.mimetype, req.file.originalname);
  res.json({
    success: true,
    data: { text: t, words: t.split(/\s+/).length, filename: req.file.originalname },
  });
});

// ------------------------------------------------------------------- Snap
export const snapSolve = asyncHandler(async (req: AuthRequest, res: Response) => {
  if (!req.file) throw new HttpError(400, "Attach an image in the 'image' field");
  const prompt = z.string().max(1000).optional().parse(req.body?.prompt);
  await run(req, res, "snap", prompt || "Snap solution", async () => {
    const out = await ai.snapSolve(req.file!.buffer, req.file!.mimetype, prompt);
    return { data: { text: out }, output: out };
  });
});

export const snapChat = asyncHandler(async (req: AuthRequest, res: Response) => {
  const b = z
    .object({
      message: z.string().trim().min(1, "Message is required").max(8000),
      history: z
        .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(8000) }))
        .max(40)
        .default([]),
    })
    .parse(req.body);
  await run(req, res, "snap", b.message, async () => {
    const out = await ai.chat(b.message, b.history);
    return { data: { text: out }, output: out };
  });
});

// ---------------------------------------------------------------- History
const tool = z.enum(TOOLS);

export const listHistory = asyncHandler(async (req: AuthRequest, res: Response) => {
  const t = tool.parse(req.params.tool);
  const data = await HistoryModel.find({ user: req.userId, tool: t }).sort({ createdAt: -1 }).limit(MAX_HISTORY);
  res.json({ success: true, data });
});

export const deleteHistoryItem = asyncHandler(async (req: AuthRequest, res: Response) => {
  const t = tool.parse(req.params.tool);
  const r = await HistoryModel.findOneAndDelete({ _id: req.params.id, user: req.userId, tool: t });
  if (!r) throw new HttpError(404, "History item not found");
  res.json({ success: true, message: "Deleted" });
});

export const clearHistory = asyncHandler(async (req: AuthRequest, res: Response) => {
  const t = tool.parse(req.params.tool);
  await HistoryModel.deleteMany({ user: req.userId, tool: t });
  res.json({ success: true, message: "History cleared" });
});