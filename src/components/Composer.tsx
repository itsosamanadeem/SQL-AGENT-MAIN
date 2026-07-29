import { SendHorizontal } from "lucide-react";
import { FormEvent, KeyboardEvent, useEffect, useRef } from "react";

interface ComposerProps {
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
  onSubmit: () => void;
}

export function Composer({ value, disabled, onChange, onSubmit }: ComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 180)}px`;
  }, [value]);

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    onSubmit();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      onSubmit();
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="sticky bottom-0 z-20 border-t border-[rgb(var(--border))] bg-gradient-to-t from-[rgb(var(--background))] via-[rgb(var(--background))] to-transparent px-4 pb-4 pt-6 sm:px-6 lg:px-10"
    >
      <div className="mx-auto max-w-4xl">
        <div className="flex items-end gap-3 rounded-[1.75rem] border border-[rgb(var(--border-strong))] bg-[rgb(var(--surface))] p-2 shadow-panel focus-within:border-blue-400">
          <textarea
            id="composer"
            ref={textareaRef}
            value={value}
            disabled={disabled}
            rows={1}
            placeholder="Ask anything..."
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={handleKeyDown}
            className="max-h-44 min-h-11 flex-1 resize-none bg-transparent px-3 py-3 text-sm leading-6 outline-none placeholder:text-[rgb(var(--muted))]"
          />
          <button
            type="submit"
            disabled={disabled || !value.trim()}
            className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-[rgb(var(--primary))] text-white shadow-lg shadow-blue-600/20 transition hover:-translate-y-0.5 disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:translate-y-0"
            aria-label="Send message"
          >
            {disabled ? (
              <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
            ) : (
              <SendHorizontal className="h-5 w-5" />
            )}
          </button>
        </div>
        <p className="mt-2 text-center text-xs text-[rgb(var(--muted))]">
          Enter to send. Shift+Enter for a new line.
        </p>
      </div>
    </form>
  );
}
