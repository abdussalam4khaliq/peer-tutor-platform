"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

const MAX_BYTES = 10 * 1024 * 1024; // matches the storage bucket limit
const PREMIUM_PDF_BYTES = 60 * 1024 * 1024; // split into parts before upload
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";
const MAX_EDGE = 2000; // longest side of a photo after shrinking, in pixels
const EXTENSIONS = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

// Phone photos are often 4 to 8 MB. Shrinking them in the browser saves the student's
// data and keeps the text readable.
async function shrinkImage(file) {
  if (!IMAGE_TYPES.includes(file.type)) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size <= 1.5 * 1024 * 1024) {
      bitmap.close?.();
      return file;
    }
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (blob && blob.size < file.size) {
      return new File([blob], "note.jpg", { type: "image/jpeg" });
    }
    return file;
  } catch {
    return file;
  }
}

export default function UploadForm({ courseId, remaining, pdfWeight = 3, premium = false }) {
  const router = useRouter();
  const supabase = createClient();
  const inputRef = useRef(null);

  const [files, setFiles] = useState([]);
  const [results, setResults] = useState([]); // [{ name, state, message }]
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function handlePick(e) {
    setError(null);
    setResults([]);
    let picked = Array.from(e.target.files || []);
    setFiles([]);

    const bad = picked.find((f) => !EXTENSIONS[f.type]);
    if (bad) {
      setError(`"${bad.name}" isn't a JPG, PNG, WEBP or PDF file.`);
      setFiles([]);
      return;
    }
    const tooBig = picked.find((f) => f.size > (premium ? PREMIUM_PDF_BYTES : MAX_BYTES) && f.type === "application/pdf");
    if (tooBig) {
      setError(`"${tooBig.name}" is over ${premium ? "60 MB. Try a smaller PDF" : "10 MB. Premium members can upload bigger PDFs, or try photos of the pages"}.`);
      setFiles([]);
      return;
    }
    if (premium) {
      setBusy(true);
      try {
        const { splitPdf } = await import("./split-pdf");
        const parts = [];
        for (const f of picked) parts.push(...(f.type === "application/pdf" ? await splitPdf(f, MAX_BYTES) : [f]));
        picked = parts;
      } catch (err) {
        setError(err.message);
        return;
      } finally {
        setBusy(false);
      }
    }
    const weight = picked.reduce((n, f) => n + (f.type === "application/pdf" ? pdfWeight : 1), 0);
    if (weight > remaining) {
      setError(
        `That would use ${weight} of your uploads (each PDF or 15-page part counts as ${pdfWeight}), but you have ${remaining} left this month.`
      );
      setFiles([]);
      return;
    }
    setFiles(picked);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (files.length === 0) {
      setError("Choose at least one photo or PDF first.");
      return;
    }
    setBusy(true);
    setError(null);

    const {
      data: { user },
    } = await supabase.auth.getUser();

    const outcome = files.map((f) => ({ name: f.name, state: "waiting", message: "" }));
    setResults([...outcome]);

    for (let i = 0; i < files.length; i++) {
      outcome[i] = { ...outcome[i], state: "uploading" };
      setResults([...outcome]);

      try {
        const file = await shrinkImage(files[i]);
        if (file.size > MAX_BYTES) throw new Error("This file is still over 10 MB after shrinking.");

        const path = `${user.id}/${crypto.randomUUID()}.${EXTENSIONS[file.type]}`;
        const { error: uploadError } = await supabase.storage
          .from("note-uploads")
          .upload(path, file, { contentType: file.type, upsert: false });
        if (uploadError) throw new Error("The upload didn't go through. Check your connection and try again.");

        const { error: insertError } = await supabase.from("note_sources").insert({
          school_course_id: courseId,
          uploader_id: user.id,
          kind: file.type === "application/pdf" ? "pdf" : "image",
          storage_path: path,
        });
        if (insertError) {
          await supabase.storage.from("note-uploads").remove([path]);
          throw new Error(
            insertError.code === "42501"
              ? "You've reached this month's upload limit."
              : "We couldn't save this upload. Please try again."
          );
        }
        outcome[i] = { ...outcome[i], state: "queued" };
      } catch (err) {
        outcome[i] = { ...outcome[i], state: "error", message: err.message };
      }
      setResults([...outcome]);
    }

    setBusy(false);
    setFiles([]);
    if (inputRef.current) inputRef.current.value = "";
    router.refresh();
  }

  const queued = results.filter((r) => r.state === "queued").length;

  if (remaining <= 0) {
    return (
      <div className="card">
        <p style={{ margin: 0 }}>
          You&apos;ve used all your uploads for this month. The limit resets at the start of next month.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="card" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <label htmlFor="note-files" style={{ fontWeight: 600 }}>
        Photos of your notes, or a PDF
      </label>
      <input id="note-files" ref={inputRef} type="file" accept={ACCEPT} multiple onChange={handlePick} disabled={busy} />
      <p style={{ fontSize: 14, color: "var(--ink-600)", margin: 0 }}>
        JPG, PNG, WEBP or PDF. You have {remaining} upload{remaining === 1 ? "" : "s"} left this month.{" "}
        {premium
          ? `PDFs up to 60 MB are split into parts of 15 pages, and each part counts as ${pdfWeight} uploads.`
          : `Files up to 10 MB. A PDF counts as ${pdfWeight} uploads and should be about 20 pages or fewer. Premium splits bigger ones for you.`}
        {files.length > 0 && ` Ready: ${files.length} file${files.length === 1 ? "" : "s"}, using ${files.reduce((n, f) => n + (f.type === "application/pdf" ? pdfWeight : 1), 0)} uploads.`}
      </p>

      {error && <p style={{ color: "red", margin: 0 }}>{error}</p>}

      {results.length > 0 && (
        <ul style={{ margin: 0, paddingLeft: 18, fontSize: 14 }}>
          {results.map((r, i) => (
            <li key={`${r.name}-${i}`}>
              {r.name}:{" "}
              {r.state === "waiting" && "waiting"}
              {r.state === "uploading" && "uploading..."}
              {r.state === "queued" && "uploaded ✓"}
              {r.state === "error" && <span style={{ color: "red" }}>{r.message}</span>}
            </li>
          ))}
        </ul>
      )}

      {!busy && queued > 0 && (
        <p style={{ color: "var(--moss)", margin: 0 }}>
          Uploaded. We&apos;re reading your notes now. This usually takes a minute or two, and you&apos;ll get a
          notification when they&apos;re added.
        </p>
      )}

      <button type="submit" className="btn btn-sm" disabled={busy || files.length === 0} style={{ alignSelf: "flex-start" }}>
        {busy ? "Working..." : files.length > 1 ? `Upload ${files.length} files` : "Upload"}
      </button>
    </form>
  );
}
