import { Check, Copy } from "lucide-react";
import { ReactNode, useState } from "react";
import ReactMarkdown from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import type { ChatMessage } from "../types/chat";

interface MessageBubbleProps {
  message: ChatMessage;
}

export function MessageBubble({ message }: MessageBubbleProps) {
  const isUser = message.role === "user";
  const [copied, setCopied] = useState(false);

  async function copy() {
    await navigator.clipboard.writeText(message.content);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  }

  return (
    <article className={`group flex gap-3 animate-bubble-in ${isUser ? "justify-end" : "justify-start"}`}>
      {!isUser && <Avatar label="AI" />}
      <div className={`flex max-w-[min(46rem,calc(100%-3.25rem))] flex-col ${isUser ? "items-end" : "items-start"}`}>
        <div
          className={`rounded-[1.35rem] px-4 py-3 text-sm leading-7 shadow-sm ${
            isUser
              ? "bg-[rgb(var(--user-bubble))] text-white"
              : "border border-[rgb(var(--border))] bg-[rgb(var(--surface))]"
          }`}
        >
          {isUser ? (
            <p className="whitespace-pre-wrap">{message.content}</p>
          ) : (
            <Markdown content={message.content} />
          )}
        </div>
        {!isUser && (
          <button
            type="button"
            onClick={copy}
            className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-[rgb(var(--border))] bg-[rgb(var(--surface))] px-3 py-1.5 text-xs font-medium text-[rgb(var(--muted))] opacity-0 shadow-sm transition hover:text-[rgb(var(--primary))] group-hover:opacity-100"
          >
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? "Copied" : "Copy"}
          </button>
        )}
      </div>
      {isUser && <Avatar label="You" isUser />}
    </article>
  );
}

function Avatar({ label, isUser = false }: { label: string; isUser?: boolean }) {
  return (
    <div
      className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-xs font-bold ${
        isUser ? "bg-slate-900 text-white dark:bg-white dark:text-slate-950" : "bg-gradient-to-br from-blue-600 to-cyan-500 text-white"
      }`}
    >
      {label}
    </div>
  );
}

function Markdown({ content }: { content: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      rehypePlugins={[rehypeHighlight]}
      components={{
        p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
        ul: ({ children }) => <ul className="my-3 list-disc space-y-1 pl-5">{children}</ul>,
        ol: ({ children }) => <ol className="my-3 list-decimal space-y-1 pl-5">{children}</ol>,
        table: ({ children }) => (
          <div className="my-4 overflow-x-auto rounded-2xl border border-[rgb(var(--border))]">
            <table className="min-w-full border-collapse text-left text-sm">{children}</table>
          </div>
        ),
        th: ({ children }) => <th className="border-b border-[rgb(var(--border))] bg-[rgb(var(--surface-soft))] px-4 py-3 text-xs font-semibold uppercase">{children}</th>,
        td: ({ children }) => <td className="border-b border-[rgb(var(--border))] px-4 py-3 align-top">{children}</td>,
        code: Code,
        pre: Pre,
      }}
    >
      {content}
    </ReactMarkdown>
  );
}

function Code({ children, className }: { children?: ReactNode; className?: string }) {
  return className ? (
    <code className={className}>{children}</code>
  ) : (
    <code className="rounded-md border border-[rgb(var(--border))] bg-[rgb(var(--surface-soft))] px-1.5 py-0.5 text-[0.9em]">
      {children}
    </code>
  );
}

function Pre({ children }: { children?: ReactNode }) {
  return (
    <div className="my-4 overflow-hidden rounded-2xl border border-slate-800 bg-slate-950">
      <pre className="overflow-x-auto p-4 text-sm leading-6 text-slate-100">{children}</pre>
    </div>
  );
}
