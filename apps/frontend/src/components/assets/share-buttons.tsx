'use client';

import { Mail, MessageCircle, Send } from 'lucide-react';

/**
 * Opens WhatsApp, Telegram or the mail app with the message already written; the admin picks the
 * customer and presses send there. Needs no API keys or SMTP.
 */
export function ShareButtons({ text, subject, label = 'Send to the customer:' }: { text: string; subject: string; label?: string }) {
  const enc = encodeURIComponent;
  const cls = 'inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-accent';
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <a className={cls} href={`https://wa.me/?text=${enc(text)}`} target="_blank" rel="noopener noreferrer">
        <MessageCircle className="h-4 w-4 text-emerald-500" /> WhatsApp
      </a>
      <a className={cls} href={`https://t.me/share/url?url=${enc(' ')}&text=${enc(text)}`} target="_blank" rel="noopener noreferrer">
        <Send className="h-4 w-4 text-sky-500" /> Telegram
      </a>
      <a className={cls} href={`mailto:?subject=${enc(subject)}&body=${enc(text)}`}>
        <Mail className="h-4 w-4 text-muted-foreground" /> Email
      </a>
    </div>
  );
}
