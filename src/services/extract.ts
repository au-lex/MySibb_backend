import path from "node:path";
import mammoth from "mammoth";
import { PDFParse } from "pdf-parse";
import { HttpError } from "../middleware/errors";

async function pdfText(buf: Buffer): Promise<string> {
  const parser = new PDFParse({ data: new Uint8Array(buf) });
  try {
    return (await parser.getText()).text;
  } finally {
    await parser.destroy().catch(() => undefined);
  }
}

const clean = (s: string) =>
  s
    .replace(/\r\n?/g, "\n")
    .replace(/^-- \d+ of \d+ --$/gm, "") // page markers added by pdf-parse
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

export async function extractText(buf: Buffer, mime: string, filename = ""): Promise<string> {
  const ext = path.extname(filename).toLowerCase();
  let out = "";
  try {
    if (ext === ".pdf" || mime === "application/pdf") {
      out = await pdfText(buf);
    } else if (ext === ".docx" || mime.includes("wordprocessingml")) {
      out = (await mammoth.extractRawText({ buffer: buf })).value;
    } else {
      out = buf.toString("utf8");
    }
  } catch (err: any) {
    console.error("Extract error:", err?.message);
    throw new HttpError(400, "Could not read that file. Make sure it is not corrupted or password protected.");
  }
  out = clean(out);
  if (!out) {
    throw new HttpError(400, "No readable text found in that file. Scanned PDFs are not supported.");
  }
  return out;
}