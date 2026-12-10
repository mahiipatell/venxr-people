// Pulls the text out of an uploaded PDF so policies can be searched by what they say.
// Best effort: a scanned or unusual PDF just isn't searchable by content.
const MAX_CHARS = 200_000;

export async function pdfText(data: Buffer, timeoutMs = 10_000): Promise<string> {
  try {
    const { getDocument, VerbosityLevel } = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = getDocument({ data: new Uint8Array(data), isEvalSupported: false, verbosity: VerbosityLevel.ERRORS });
    const work = (async () => {
      const doc = await task.promise;
      let out = "";
      for (let i = 1; i <= Math.min(doc.numPages, 200) && out.length < MAX_CHARS; i++) {
        const content = await (await doc.getPage(i)).getTextContent();
        out += content.items.map((it) => ("str" in it ? it.str : "")).join(" ") + "\n";
      }
      await doc.destroy();
      return out.replace(/\s+/g, " ").trim().slice(0, MAX_CHARS);
    })();
    const timer = new Promise<string>((resolve) => setTimeout(() => resolve(""), timeoutMs));
    const text = await Promise.race([work, timer]);
    if (!text) void task.destroy();
    return text;
  } catch {
    return "";
  }
}

/** A real PDF starts with "%PDF-". Checked as well as the browser's claimed file type. */
export const looksLikePdf = (data: Buffer) => data.subarray(0, 5).toString("latin1") === "%PDF-";
