// Cuts a long or heavy PDF into parts the note reader can handle. Runs in the browser.
const PAGES_PER_PART = 15;

export async function splitPdf(file, maxBytes) {
  const { PDFDocument } = await import("pdf-lib");
  let source;
  try {
    source = await PDFDocument.load(await file.arrayBuffer());
  } catch {
    // unreadable or password-protected: small files still go up as they are
    if (file.size <= maxBytes) return [file];
    throw new Error(`"${file.name}" can't be split. It may be password-protected or damaged.`);
  }
  const total = source.getPageCount();
  if (total <= PAGES_PER_PART && file.size <= maxBytes) return [file];

  const parts = [];
  async function cut(from, to) {
    const doc = await PDFDocument.create();
    const pages = await doc.copyPages(source, Array.from({ length: to - from }, (_, i) => from + i));
    pages.forEach((p) => doc.addPage(p));
    const bytes = await doc.save();
    if (bytes.length > maxBytes) {
      if (to - from === 1) throw new Error(`Page ${from + 1} of "${file.name}" is over 10 MB on its own. Try a photo of that page.`);
      const middle = Math.ceil((from + to) / 2);
      await cut(from, middle);
      await cut(middle, to);
      return;
    }
    parts.push(new File([bytes], `${file.name.replace(/\.pdf$/i, "")} (pages ${from + 1}-${to}).pdf`, { type: "application/pdf" }));
  }
  for (let i = 0; i < total; i += PAGES_PER_PART) await cut(i, Math.min(total, i + PAGES_PER_PART));
  return parts;
}
