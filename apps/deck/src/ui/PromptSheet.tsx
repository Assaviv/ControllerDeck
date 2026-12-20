import { useState, type FormEvent } from 'react';
import { PROMPT_TEXT_MAX } from '@controllerdeck/protocol';
import { usePrompt } from '../state/prompt';

/** Bottom sheet asking for a line of text when a connector needs it (e.g. a search query). */
export function PromptSheet() {
  const current = usePrompt((s) => s.current);
  const answer = usePrompt((s) => s.answer);
  if (!current) return null;
  // Keyed by promptId so a new prompt starts with an empty field.
  return <Sheet key={current.promptId} {...current} answer={answer} />;
}

function Sheet(props: {
  title: string;
  placeholder?: string;
  answer: (text: string | null) => void;
}) {
  const [text, setText] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    props.answer(text);
  };
  return (
    <div
      className="fixed inset-0 z-20 flex items-end bg-black/50"
      onClick={() => props.answer(null)}
    >
      <form
        className="w-full rounded-t-2xl bg-slate-900 p-5 pb-8"
        onClick={(e) => e.stopPropagation()}
        onSubmit={submit}
      >
        <h2 className="mb-3 text-lg font-semibold">{props.title}</h2>
        <input
          autoFocus
          dir="auto"
          enterKeyHint="send"
          maxLength={PROMPT_TEXT_MAX}
          value={text}
          placeholder={props.placeholder}
          onChange={(e) => setText(e.target.value)}
          className="w-full rounded-xl bg-slate-800 px-4 py-3 text-base outline-none focus:ring-2 focus:ring-sky-500"
        />
        <div className="mt-4 flex gap-3">
          <button
            type="button"
            className="flex-1 rounded-xl bg-slate-800 py-3"
            onClick={() => props.answer(null)}
          >
            Cancel
          </button>
          <button type="submit" className="flex-1 rounded-xl bg-sky-600 py-3 font-medium">
            Send
          </button>
        </div>
      </form>
    </div>
  );
}
