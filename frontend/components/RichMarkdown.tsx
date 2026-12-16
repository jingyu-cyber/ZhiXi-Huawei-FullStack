"use client";

import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { formatReadableMath } from "@/lib/mathRender";

interface RichMarkdownProps {
  content: string;
  className?: string;
}

export default function RichMarkdown({ content, className }: RichMarkdownProps) {
  return (
    <div className={className ? `lx-markdown ${className}` : "lx-markdown"}>
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{formatReadableMath(content)}</ReactMarkdown>
    </div>
  );
}
