import React, { useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { ExternalLink, Loader2, Send } from 'lucide-react';
import type { GuideMessage, LatLngPoint, TourStop } from '../types/tour';

interface GuidePanelProps {
  cityLabel: string;
  center: LatLngPoint;
  stops: TourStop[];
  timeBudgetMinutes: number;
  messages: GuideMessage[];
  onSendMessage: (question: string) => Promise<void>;
  loading: boolean;
}

const STARTER_PROMPTS = [
  'How is this walk going to feel from start to finish?',
  'Which well-known spot is the highlight of my route?',
  'Where is the best scenery and what should I look for?',
  'Suggest a cozy cafe swap from nearby spots',
];

export const GuidePanel: React.FC<GuidePanelProps> = ({
  cityLabel,
  messages,
  onSendMessage,
  loading,
}) => {
  const [input, setInput] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || loading) return;
    setInput('');
    await onSendMessage(trimmed);
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleQuickPrompt = async (prompt: string) => {
    if (loading) return;
    await onSendMessage(prompt);
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  return (
    <div className="flex h-full min-h-[420px] flex-col">
      <div className="border-b border-slate-200 px-5 py-3.5">
        <h2 className="text-sm font-semibold text-slate-900">
          Walking guide{cityLabel ? ` · ${cityLabel}` : ''}
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Ask how your walk will feel, what scenery to look for, which iconic spot shines brightest, or how to tweak it to your pace.
        </p>
      </div>

      <div className="panel-scroll flex-1 space-y-4 overflow-y-auto px-5 py-4">
        {messages.length === 0 && (
          <div className="space-y-3 pt-2">
            <p className="text-xs font-medium text-slate-500">Try asking</p>
            <div className="flex flex-col gap-2">
              {STARTER_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => void handleQuickPrompt(prompt)}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 transition-colors hover:border-emerald-800/40 hover:bg-emerald-50/40 hover:text-emerald-950"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => (
          <div
            key={msg.id}
            className={msg.role === 'user' ? 'flex justify-end' : 'flex flex-col items-start'}
          >
            {msg.role === 'user' ? (
              <div className="max-w-[85%] rounded-lg bg-slate-900 px-3.5 py-2.5 text-xs leading-relaxed text-white">
                {msg.text}
              </div>
            ) : (
              <div
                className={`w-full rounded-lg border px-4 py-3 text-xs ${
                  msg.error
                    ? 'border-red-200 bg-red-50 text-red-800'
                    : 'border-slate-200 bg-slate-50/80 text-slate-800'
                }`}
              >
                {msg.notice && (
                  <p className="mb-2 rounded border border-amber-200/70 bg-amber-50/80 px-2 py-1 text-[11px] text-amber-800">
                    {msg.notice}
                  </p>
                )}
                <div className="guide-prose">
                  <ReactMarkdown remarkPlugins={[remarkGfm]}>
                    {msg.text}
                  </ReactMarkdown>
                </div>

                {msg.places && msg.places.length > 0 && (
                  <div className="mt-3 space-y-2 border-t border-slate-200 pt-2.5">
                    <p className="text-[11px] font-medium text-slate-500">
                      Mentioned places on Google Maps
                    </p>
                    <div className="space-y-2">
                      {msg.places.map((p) => (
                        <div key={p.url} className="text-xs">
                          <a
                            href={p.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 font-medium text-emerald-900 hover:underline"
                          >
                            {p.name || 'Open in Google Maps'}
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </a>
                          {p.reviewSnippets.length > 0 && (
                            <p className="mt-0.5 line-clamp-2 text-[11px] italic text-slate-500">
                              &ldquo;{p.reviewSnippets[0]}&rdquo;
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}

        {loading && (
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-900" />
            Picturing the walk &amp; best views for you...
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="border-t border-slate-200 bg-white px-5 py-3"
      >
        <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 focus-within:border-emerald-800 focus-within:ring-2 focus-within:ring-emerald-900/10">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about your walk..."
            className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!input.trim() || loading}
            aria-label="Send question"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-emerald-900 text-white transition-colors hover:bg-emerald-950 disabled:opacity-40"
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        </div>
      </form>
    </div>
  );
};
