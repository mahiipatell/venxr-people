// A small, safe Markdown renderer for policies: headings, lists, bold and notes.
// It builds React elements (never raw HTML), so policy text can't inject scripts.
import type { ReactNode } from "react";

function inline(text: string): ReactNode[] {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> : part,
  );
}

export function Markdown({ text }: { text: string }) {
  const blocks: ReactNode[] = [];
  const lines = text.split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i++;
      continue;
    }
    if (line.startsWith("## ")) {
      blocks.push(<h2 key={i} className="t2" style={{ marginTop: 8 }}>{inline(line.slice(3))}</h2>);
      i++;
    } else if (line.startsWith("> ")) {
      blocks.push(<div key={i} className="ban warn"><p className="p">{inline(line.slice(2))}</p></div>);
      i++;
    } else if (/^[-*] /.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*] /.test(lines[i]!)) items.push(lines[i++]!.slice(2));
      blocks.push(
        <ul key={i} className="p" style={{ margin: 0, paddingLeft: 20, display: "flex", flexDirection: "column", gap: 4 }}>
          {items.map((it, k) => <li key={k}>{inline(it)}</li>)}
        </ul>,
      );
    } else {
      blocks.push(<p key={i} className="p">{inline(line)}</p>);
      i++;
    }
  }
  return <>{blocks}</>;
}
