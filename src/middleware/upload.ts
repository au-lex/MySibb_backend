import multer from "multer";
import path from "node:path";
import { HttpError } from "./errors";

const IMAGE_MIMES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);

export const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (!IMAGE_MIMES.has(file.mimetype)) {
      return cb(new Error(`Unsupported image type: ${file.mimetype || "unknown"}`));
    }
    cb(null, true);
  },
});

// Documents the study tools can read. Phones often send a vague mime type
// (application/octet-stream), so the extension is checked as well.
const DOC_EXTS = new Set([".pdf", ".docx", ".txt", ".md"]);
const DOC_MIMES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "text/markdown",
]);

export const documentUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase();
    if (!DOC_EXTS.has(ext) && !DOC_MIMES.has(file.mimetype)) {
      return cb(new HttpError(400, "Unsupported file. Upload a PDF, DOCX or TXT file."));
    }
    cb(null, true);
  },
});