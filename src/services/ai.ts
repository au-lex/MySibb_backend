import OpenAI from "openai";
import { HttpError } from "../middleware/errors";

let client: OpenAI | null = null;
const openai = () => {
  if (!client) {
    if (!process.env.OPENAI_API_KEY) throw new HttpError(503, "AI service is not configured");
    client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
  return client;
};

const MODEL = () => process.env.OPENAI_MODEL || "gpt-4.1";

type Msg = { role: "user" | "assistant"; content: string };

async function complete(
  instructions: string,
  input: string | Msg[],
  maxTokens = 2048,
  opts: { json?: boolean } = {}
): Promise<string> {
  try {
    const res = await openai().responses.create({
      model: MODEL(),
      instructions,
      input,
      max_output_tokens: maxTokens,
      store: false,
      ...(opts.json ? { text: { format: { type: "json_object" as const } } } : {}),
    });
    return (res.output_text ?? "").trim();
  } catch (err: any) {
    if (err instanceof HttpError) throw err;
    console.error("AI error:", err?.status, err?.message);
    throw new HttpError(502, "The AI service is unavailable. Try again.");
  }
}

function parseJson<T>(raw: string): T {
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end === -1) throw new HttpError(502, "AI returned an unreadable response. Try again.");
  try {
    return JSON.parse(raw.slice(start, end + 1)) as T;
  } catch {
    throw new HttpError(502, "AI returned an unreadable response. Try again.");
  }
}

const words = (s: string) => (s.trim() ? s.trim().split(/\s+/).length : 0);
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------- Paraphrase
const PARAPHRASE_STYLE: Record<string, string> = {
  Standard: "Rewrite clearly in a neutral style.",
  Fluent: "Rewrite so it reads smoothly and naturally.",
  Formal: "Rewrite in a formal, professional register.",
  Creative: "Rewrite with fresh, vivid wording while keeping the meaning.",
  Shorten: "Rewrite as a noticeably shorter version that keeps every key point.",
};

export const paraphrase = (text: string, mode: string) =>
  complete(
    "You are a precise writing assistant. Preserve the original meaning, facts and language. Return ONLY the rewritten text, no preamble.",
    `${PARAPHRASE_STYLE[mode] ?? PARAPHRASE_STYLE.Standard}\n\nText:\n${text}`,
    4096
  );

// ------------------------------------------------------------------- Grammar
export interface GrammarOut {
  corrected: string;
  issues: { original: string; suggestion: string; reason: string }[];
}

export async function grammar(text: string): Promise<GrammarOut> {
  const raw = await complete(
    "You are a meticulous proofreader. Fix grammar, spelling, punctuation and capitalization without changing meaning or tone. " +
      'Respond with ONLY a JSON object: {"corrected": string, "issues": [{"original": string, "suggestion": string, "reason": string}]}. ' +
      "List each distinct fix once, with short reasons. If the text is already correct, return it unchanged with an empty issues array.",
    text,
    4096,
    { json: true }
  );
  const out = parseJson<GrammarOut>(raw);
  return { corrected: out.corrected ?? text, issues: Array.isArray(out.issues) ? out.issues : [] };
}

// --------------------------------------------------------------------- Essay
const SOURCE_CAP = 20000;
const withSource = (source?: string) =>
  source?.trim()
    ? `\n\nUse the following uploaded material as the brief / reference. Draw on it, but do not copy it verbatim:\n"""\n${source.trim().slice(0, SOURCE_CAP)}\n"""`
    : "";

export const essay = (a: { topic: string; type: string; length: string; tone: string; source?: string }) => {
  const target = a.length.match(/\d+/)?.[0] ?? "600";
  return complete(
    "You are an expert essay writer. Write original, well-structured essays with a clear introduction, body paragraphs and a conclusion. " +
      "Use plain text with the headings 'Introduction', 'Body' (or titled body sections) and 'Conclusion'. No markdown symbols.",
    `Write a ${a.type} essay in a ${a.tone} tone of about ${target} words on: ${a.topic || "the topic described in the material below"}` +
      withSource(a.source),
    Math.min(8000, Math.ceil(Number(target) * 2.2) + 400)
  );
};

// ---------------------------------------------------------------------- Poem
export const poem = (a: { topic: string; style: string; mood: string; source?: string }) =>
  complete(
    "You are a poet. Return ONLY the poem, optionally with a short title on the first line. Follow the requested form strictly.",
    `Write a ${a.mood} ${a.style} poem about: ${a.topic || "the theme of the material below"}` + withSource(a.source),
    1200
  );

// ------------------------------------------------------------------- Summary
export const summarize = (a: { title: string; author: string; length: string; format: string; content: string }) => {
  const by = a.author ? ` by ${a.author}` : "";
  const system =
    "You write accurate summaries. Plain text only, no markdown symbols. Use short headings and '•' bullets when the format calls for them.";
  const lengthHint =
    a.length === "Brief" ? "about 150 words" : a.length === "Detailed" ? "about 700 words" : "about 350 words";
  if (a.content.trim()) {
    return complete(
      system + " Use ONLY the provided text.",
      `Summarize the following text${a.title ? ` (from "${a.title}"${by})` : ""} in ${lengthHint}. Format: ${a.format}.\n\n${a.content}`,
      3000
    );
  }
  return complete(
    system + " If you do not reliably know the book, say so plainly instead of guessing.",
    `Summarize the book "${a.title}"${by} in ${lengthHint}. Format: ${a.format}.`,
    3000
  );
};

// ---------------------------------------------------------------- Plagiarism
export interface PlagiarismOut {
  plagiarizedPercent: number;
  originalPercent: number;
  matches: { snippet: string; source: string; similarity: number }[];
}

/**
 * Web-search based originality check (OpenAI Responses API + web_search tool). The model may only
 * report matches it actually found; the server verifies every snippet is in the input and
 * computes the percentage itself. Best-effort web check, not a licensed plagiarism database
 * (Turnitin / Copyleaks), and it cannot see paywalled or offline sources.
 */
export async function plagiarism(text: string): Promise<PlagiarismOut> {
  const instructions =
    "You check text for plagiarism using web search. Search for several distinctive sentences from the text (at most 5 searches). " +
    "Report a match ONLY if you found a real page containing the same or near-identical wording. Never invent sources or URLs. " +
    'Your final answer must be ONLY a JSON object: {"matches":[{"snippet": string copied VERBATIM from the user text, "source": full URL, "similarity": integer 0-100}]}. ' +
    'If nothing matches, return {"matches":[]}.';

  let finalText = "";
  try {
    const res = await openai().responses.create({
      model: MODEL(),
      instructions,
      input: `Text to check:\n\n${text}`,
      tools: [{ type: "web_search" } as any],
      max_output_tokens: 3000,
      store: false,
    });
    finalText = res.output_text ?? "";
  } catch (err: any) {
    console.error("Plagiarism AI error:", err?.status, err?.message);
    throw new HttpError(502, "The AI service is unavailable. Try again.");
  }

  let raw: { matches?: { snippet: string; source: string; similarity: number }[] } = {};
  try {
    raw = parseJson(finalText);
  } catch {
    raw = { matches: [] };
  }

  const haystack = norm(text);
  const seen = new Set<string>();
  const matches = (raw.matches ?? [])
    .filter((m) => m?.snippet && /^https?:\/\//i.test(m.source ?? "") && haystack.includes(norm(m.snippet)))
    .filter((m) => (seen.has(norm(m.snippet)) ? false : (seen.add(norm(m.snippet)), true)))
    .map((m) => ({
      snippet: m.snippet.trim(),
      source: m.source,
      similarity: Math.max(0, Math.min(100, Math.round(Number(m.similarity) || 0))),
    }));

  const total = words(text);
  const flagged = matches.reduce((n, m) => n + words(m.snippet), 0);
  const plagiarizedPercent = total === 0 ? 0 : Math.min(100, Math.round((flagged / total) * 100));
  return { plagiarizedPercent, originalPercent: 100 - plagiarizedPercent, matches };
}

// ----------------------------------------------------------------- Snap / chat
const SNAP_SYSTEM =
  "You are MySibb, a patient study assistant. Solve problems step by step and show the final answer clearly. " +
  "Use plain text (no markdown symbols), numbered steps, and Unicode math where helpful. If the image is unreadable, say what you need.";

export async function snapSolve(image: Buffer, mime: string, prompt?: string): Promise<string> {
  try {
    const res = await openai().responses.create({
      model: MODEL(),
      instructions: SNAP_SYSTEM,
      input: [
        {
          role: "user",
          content: [
            { type: "input_text", text: prompt?.trim() || "Solve the problem or explain the content in this image, step by step." },
            { type: "input_image", image_url: `data:${mime};base64,${image.toString("base64")}`, detail: "high" },
          ],
        },
      ],
      max_output_tokens: 3000,
      store: false,
    });
    return (res.output_text ?? "").trim();
  } catch (err: any) {
    console.error("Snap AI error:", err?.status, err?.message);
    throw new HttpError(502, "The AI service is unavailable. Try again.");
  }
}

export const chat = (message: string, history: Msg[]) =>
  complete(SNAP_SYSTEM, [...history.slice(-20), { role: "user", content: message }], 2000);

// ------------------------------------------------------------------ AI check
export interface AiCheckOut {
  aiPercent: number;
  humanPercent: number;
  verdict: string;
  summary: string;
  flagged: { snippet: string; reason: string }[];
}

const verdictOf = (ai: number) =>
  ai < 20 ? "Likely human-written" : ai < 50 ? "Mostly human, with some AI-like passages" : ai < 80 ? "Mixed or possibly AI-assisted" : "Likely AI-generated";

/**
 * LLM-based estimate of how AI-written a text looks. No detector is reliable (they give false
 * positives, especially on non-native writers and formal text), so the result is a signal, not
 * proof. The server verifies every flagged snippet exists in the input and derives the verdict.
 */
export async function aiCheck(text: string): Promise<AiCheckOut> {
  const raw = await complete(
    "You are an expert at telling AI-generated text from human writing. Judge only the style: uniform sentence rhythm, generic phrasing, " +
      "stock transitions, hedging, lack of concrete detail or personal voice, over-polished structure versus natural variation, specifics and quirks. " +
      "Be conservative: never claim certainty, and do not penalise formal or non-native writing by itself. " +
      'Respond with ONLY a JSON object: {"aiPercent": integer 0-100 (estimated share of the text that reads as AI-written), ' +
      '"summary": string (2 short sentences on what drove the estimate), ' +
      '"flagged": [{"snippet": string copied VERBATIM from the text (one sentence or less), "reason": string}]} with at most 6 flagged items. ' +
      "Use an empty flagged array if nothing stands out.",
    `Text to analyse:\n\n${text}`,
    2000,
    { json: true }
  );
  const out = parseJson<{ aiPercent?: number; summary?: string; flagged?: { snippet: string; reason: string }[] }>(raw);

  const haystack = norm(text);
  const seen = new Set<string>();
  const flagged = (Array.isArray(out.flagged) ? out.flagged : [])
    .filter((f) => f?.snippet && haystack.includes(norm(f.snippet)))
    .filter((f) => (seen.has(norm(f.snippet)) ? false : (seen.add(norm(f.snippet)), true)))
    .slice(0, 6)
    .map((f) => ({ snippet: f.snippet.trim(), reason: String(f.reason ?? "").trim() }));

  const aiPercent = Math.max(0, Math.min(100, Math.round(Number(out.aiPercent) || 0)));
  return {
    aiPercent,
    humanPercent: 100 - aiPercent,
    verdict: verdictOf(aiPercent),
    summary: String(out.summary ?? "").trim(),
    flagged,
  };
}