"use client";

import katex from "katex";

type Segment =
  | { type: "text"; value: string }
  | { type: "math"; value: string; display: boolean; source: string };

const COMPLETE_MATH = /(\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$\$[\s\S]*?\$\$|(?<!\\)\$(?!\$)(?:\\.|[^$\\])+?(?<!\\)\$)/g;

function splitMath(value: string): Segment[] {
  const text = String(value ?? "");
  const segments: Segment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(COMPLETE_MATH)) {
    const index = match.index ?? 0;
    const source = match[0];

    if (index > lastIndex) {
      segments.push({ type: "text", value: text.slice(lastIndex, index) });
    }

    let display = false;
    let math = source;

    if (source.startsWith("\\[") && source.endsWith("\\]")) {
      display = true;
      math = source.slice(2, -2);
    } else if (source.startsWith("\\(") && source.endsWith("\\)")) {
      math = source.slice(2, -2);
    } else if (source.startsWith("$$") && source.endsWith("$$")) {
      display = true;
      math = source.slice(2, -2);
    } else if (source.startsWith("$") && source.endsWith("$")) {
      math = source.slice(1, -1);
    }

    // Display delimiters are sometimes produced around small formulas inside a sentence.
    // Keep those formulas on the text baseline; reserve display mode for formulas that
    // genuinely occupy their own line.
    if (display) {
      const lineStart = text.lastIndexOf("\n", Math.max(0, index - 1)) + 1;
      const nextLineBreak = text.indexOf("\n", index + source.length);
      const lineEnd = nextLineBreak === -1 ? text.length : nextLineBreak;
      const beforeOnLine = text.slice(lineStart, index).trim();
      const afterOnLine = text.slice(index + source.length, lineEnd).trim();
      if (beforeOnLine || afterOnLine) display = false;
    }

    segments.push({ type: "math", value: math.trim(), display, source });
    lastIndex = index + source.length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: "text", value: text.slice(lastIndex) });
  }

  return segments.length ? segments : [{ type: "text", value: text }];
}

function renderFormula(math: string, display: boolean) {
  try {
    return katex.renderToString(math, {
      displayMode: display,
      throwOnError: true,
      strict: "warn",
      trust: false,
      output: "htmlAndMathml",
    });
  } catch {
    return null;
  }
}

export default function MathText({ children, compactProse = false }: { children: string; compactProse?: boolean }) {
  const source = compactProse
    ? String(children ?? "").replace(/\r\n/g, "\n").split(/\n{2,}/).map((paragraph) => paragraph.replace(/\s*\n\s*/g, " ").trim()).join("\n\n")
    : children;
  const segments = splitMath(source);

  return (
    <>
      {segments.map((segment, index) => {
        if (segment.type === "text") {
          return <span key={`text-${index}`}>{segment.value}</span>;
        }

        const html = renderFormula(segment.value, segment.display);
        if (!html) return <span key={`fallback-${index}`}>{segment.source}</span>;

        return segment.display ? (
          <span
            key={`math-${index}`}
            className="chat-math chat-math--block"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        ) : (
          <span
            key={`math-${index}`}
            className="chat-math chat-math--inline"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        );
      })}
    </>
  );
}
