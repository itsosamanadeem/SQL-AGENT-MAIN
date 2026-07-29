export function TypingIndicator() {
  return (
    <div className="flex items-center gap-3 animate-bubble-in">
      <div className="grid h-9 w-9 place-items-center rounded-full bg-gradient-to-br from-blue-600 to-cyan-500 text-xs font-bold text-white">
        AI
      </div>
      <div className="rounded-3xl border border-[rgb(var(--border))] bg-[rgb(var(--surface))] px-4 py-3 shadow-sm">
        <div className="flex gap-1.5" aria-label="AI is typing">
          <span className="h-2 w-2 animate-typing rounded-full bg-[rgb(var(--muted))]" />
          <span className="h-2 w-2 animate-typing rounded-full bg-[rgb(var(--muted))] [animation-delay:120ms]" />
          <span className="h-2 w-2 animate-typing rounded-full bg-[rgb(var(--muted))] [animation-delay:240ms]" />
        </div>
      </div>
    </div>
  );
}
