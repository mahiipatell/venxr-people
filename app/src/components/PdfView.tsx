// Reads a policy PDF inside the app (brief M6: "read in-app"). Phones don't show PDFs inline
// reliably (Android Chrome downloads them, iPhone shows one page), so pages are drawn with
// pdf.js. Loaded only when someone opens a PDF policy.
import { useEffect, useRef, useState } from "react";
import { API_URL } from "../lib/api";
import { Icon, Spinner } from "./kit";

export default function PdfView({ url, title }: { url: string; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [pages, setPages] = useState(0);
  const full = url.startsWith("http") ? url : `${API_URL}${url}`;

  useEffect(() => {
    let cancelled = false;
    let destroy: (() => void) | null = null;
    (async () => {
      try {
        const pdfjs = await import("pdfjs-dist");
        const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
        pdfjs.GlobalWorkerOptions.workerSrc = worker;
        const task = pdfjs.getDocument({ url: full, isEvalSupported: false });
        destroy = () => void task.destroy();
        const doc = await task.promise;
        if (cancelled || !box.current) return;
        setPages(doc.numPages);
        box.current.innerHTML = "";
        const width = Math.min(box.current.clientWidth || 360, 900);
        const ratio = Math.min(window.devicePixelRatio || 1, 2);
        for (let i = 1; i <= doc.numPages && !cancelled; i++) {
          const page = await doc.getPage(i);
          const base = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({ scale: (width / base.width) * ratio });
          const canvas = document.createElement("canvas");
          canvas.width = viewport.width;
          canvas.height = viewport.height;
          canvas.style.width = "100%";
          canvas.setAttribute("aria-label", `${title}, page ${i} of ${doc.numPages}`);
          canvas.setAttribute("role", "img");
          box.current.appendChild(canvas);
          await page.render({ canvas, viewport }).promise;
          if (i === 1) setState("ready");
        }
      } catch {
        if (!cancelled) setState("error");
      }
    })();
    return () => {
      cancelled = true;
      destroy?.();
    };
  }, [full, title]);

  return (
    <section className="col" style={{ gap: 8 }}>
      {state === "loading" && <div className="center" style={{ padding: 40 }}><Spinner /><p className="s">Opening the PDF…</p></div>}
      {state === "error" && (
        <div className="ban bad" role="alert"><Icon name="warn" /><p className="p">Couldn't show the PDF here. Use <span className="b">Open PDF</span> below instead.</p></div>
      )}
      <div ref={box} className="pdf-pages" />
      <div className="r8 sp">
        {pages > 0 && <span className="s">{pages} {pages === 1 ? "page" : "pages"}</span>}
        <a className="btn sec sm" href={full} target="_blank" rel="noreferrer"><Icon name="download" size="s" />Open PDF</a>
      </div>
    </section>
  );
}
