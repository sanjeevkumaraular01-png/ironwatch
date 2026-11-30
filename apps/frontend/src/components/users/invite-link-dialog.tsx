'use client';

import * as Dialog from '@radix-ui/react-dialog';
import { format } from 'date-fns';
import { Check, Copy, MailCheck, X } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ShareButtons } from '@/components/assets/share-buttons';

export interface InviteLink {
  email: string;
  token: string;
  expiresAt: string;
  emailed: boolean;
  /** 'reset' for someone who has a password and lost it; an invitation otherwise */
  kind?: 'invite' | 'reset';
}

/** After inviting someone new, or making a reset link: the one-time link to choose a password, to copy or send. */
export function InviteLinkDialog({ invite, onClose }: { invite: InviteLink | null; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const reset = invite?.kind === 'reset';
  const url = invite && typeof window !== 'undefined' ? `${window.location.origin}/invite/${invite.token}` : '';
  const until = invite ? format(new Date(invite.expiresAt), 'd MMM') : '';
  const message = !invite ? '' : reset
    ? `Your Webyne IronWatch password: choose a new one here (works once, until ${until}): ${url}`
    : `You are invited to Webyne IronWatch. Choose your password here (works once, until ${until}): ${url}`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error('Copy failed: select the link and copy it by hand');
    }
  };

  return (
    <Dialog.Root open={!!invite} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-background/60 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 rounded-xl border border-border bg-card p-6 shadow-xl">
          <div className="mb-3 flex items-start justify-between gap-4">
            <div>
              <Dialog.Title className="text-lg font-semibold text-foreground">{reset ? 'Password reset for' : 'Invitation for'} {invite?.email}</Dialog.Title>
              <Dialog.Description className="text-sm text-muted-foreground">
                Send this link to the person. They choose {reset ? 'a new password' : 'their own password'} with it; nobody else learns it.
                {reset && ' Their other signed-in sessions end when they do.'} It works once, until {invite && format(new Date(invite.expiresAt), 'd MMM, HH:mm')}.
              </Dialog.Description>
            </div>
            <Dialog.Close className="rounded-md p-1 text-muted-foreground hover:bg-accent" aria-label="Close">
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>

          {invite?.emailed && (
            <p className="mb-3 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">
              <MailCheck className="h-4 w-4" /> Also emailed to {invite.email}
            </p>
          )}

          <div className="flex gap-2">
            <input id="invite-url" readOnly value={url} onFocus={(e) => e.target.select()} className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs text-foreground" />
            <button onClick={copy} className="flex shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground">
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <div className="mt-4">
            <ShareButtons text={message} subject={reset ? 'Your Webyne IronWatch password' : 'Your Webyne IronWatch invitation'} label="Send to them:" />
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
