'use client';

import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { toast } from 'sonner';
import { CheckCircle2, AlertTriangle, Loader2, Search, X } from 'lucide-react';
import {
  useChannelSetup,
  useCreateAlertChannel,
  useFindTelegramChats,
  useTestAlertChannel,
  type ChannelType,
  type TelegramChat,
} from '@/hooks/use-alerts';

export const CHANNEL_CHOICES: { type: ChannelType; label: string }[] = [
  { type: 'TELEGRAM', label: 'Telegram' },
  { type: 'WHATSAPP', label: 'WhatsApp' },
  { type: 'EMAIL', label: 'Email' },
  { type: 'SLACK', label: 'Slack' },
  { type: 'WEBHOOK', label: 'Webhook' },
];

const DEFAULT_NAME: Partial<Record<ChannelType, string>> = {
  TELEGRAM: 'Ops Telegram',
  WHATSAPP: 'On-call WhatsApp',
  EMAIL: 'Ops email',
  SLACK: 'Ops Slack',
  WEBHOOK: 'Webhook',
};

const inputCls =
  'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary';

function Field({ id, label, hint, children }: { id: string; label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-medium text-foreground">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function Steps({ children }: { children: React.ReactNode }) {
  return <ol className="list-decimal space-y-1 rounded-lg bg-muted/50 py-3 pl-8 pr-3 text-xs text-muted-foreground">{children}</ol>;
}

export function ChannelDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const create = useCreateAlertChannel();
  const { data: setup } = useChannelSetup();
  const findChats = useFindTelegramChats();
  const test = useTestAlertChannel();

  const [type, setType] = useState<ChannelType>('TELEGRAM');
  const [name, setName] = useState('');
  const [cfg, setCfg] = useState<Record<string, string>>({ provider: 'meta', templateLanguage: 'en' });
  const [chats, setChats] = useState<TelegramChat[] | null>(null);
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setCfg((c) => ({ ...c, [k]: e.target.value }));

  useEffect(() => {
    if (!open) {
      setType('TELEGRAM');
      setName('');
      setCfg({ provider: 'meta', templateLanguage: 'en' });
      setChats(null);
    }
  }, [open]);

  const lookupChats = () =>
    findChats.mutate((cfg.botToken ?? '').replace(/\s+/g, ''), {
      onSuccess: (r) => {
        setChats(r.chats);
        if (r.chats.length === 1) setCfg((c) => ({ ...c, chatId: r.chats[0].id }));
        if (!r.chats.length) toast.info(`No chats yet. Open ${r.bot} in Telegram, press Start or send it a message, then try again.`);
      },
    });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const keys: Record<string, string[]> = {
      EMAIL: ['to'],
      SLACK: ['webhookUrl'],
      WEBHOOK: ['url'],
      TELEGRAM: ['botToken', 'chatId'],
      WHATSAPP:
        cfg.provider === 'twilio'
          ? ['provider', 'accountSid', 'authToken', 'from', 'to']
          : ['provider', 'phoneNumberId', 'accessToken', 'templateName', 'templateLanguage', 'to'],
    };
    const config = Object.fromEntries((keys[type] ?? []).map((k) => [k, (cfg[k] ?? '').trim()]).filter(([, v]) => v));
    try {
      const created = await create.mutateAsync({ name: (name || DEFAULT_NAME[type] || type).trim(), type, config, enabled: true });
      onOpenChange(false);
      // Send a test straight away so the user sees at once whether messages arrive
      const tid = toast.loading(`Channel saved. Sending a test through ${created.name}…`);
      test.mutate(created.id, {
        onSuccess: (r) =>
          r.success
            ? toast.success(`Test sent. Check ${type === 'EMAIL' ? 'your inbox' : 'your phone'}.`, { id: tid })
            : toast.error(`Channel saved, but the test failed: ${r.message}`, { id: tid, duration: 12_000 }),
        onError: () => toast.dismiss(tid),
      });
    } catch {
      // the API error is shown by the global handler
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-background/60 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-50 max-h-[90vh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-card p-6 shadow-xl">
          <div className="mb-5 flex items-center justify-between">
            <div>
              <Dialog.Title className="text-base font-semibold text-foreground">Add notification channel</Dialog.Title>
              <Dialog.Description className="text-xs text-muted-foreground">Where alerts from your rules are sent.</Dialog.Description>
            </div>
            <Dialog.Close className="rounded-md p-1 text-muted-foreground hover:bg-accent" aria-label="Close">
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>

          <form onSubmit={submit} className="space-y-4">
            <div className="flex flex-wrap gap-1 rounded-lg border border-border p-0.5" role="tablist" aria-label="Channel type">
              {CHANNEL_CHOICES.map((c) => (
                <button
                  key={c.type}
                  type="button"
                  role="tab"
                  aria-selected={type === c.type}
                  onClick={() => setType(c.type)}
                  className={`flex-1 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${type === c.type ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                >
                  {c.label}
                </button>
              ))}
            </div>

            <Field id="ch-name" label="Name">
              <input id="ch-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={DEFAULT_NAME[type]} className={inputCls} />
            </Field>

            {type === 'TELEGRAM' && (
              <>
                <Steps>
                  <li>In Telegram, open <b>@BotFather</b>, send <code>/newbot</code> and copy the bot token it gives you.</li>
                  <li>Open your new bot and press <b>Start</b>. For a team group, add the bot to the group and send any message there.</li>
                  <li>Paste the token below and click <b>Find my chat</b>.</li>
                </Steps>
                <Field id="ch-bot" label="Bot token">
                  <div className="flex gap-2">
                    <input id="ch-bot" type="password" autoComplete="off" value={cfg.botToken ?? ''} onChange={set('botToken')} placeholder="123456789:AA…" className={inputCls} />
                    <button
                      type="button"
                      onClick={lookupChats}
                      disabled={!cfg.botToken || findChats.isPending}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border px-3 text-xs font-medium text-foreground hover:bg-accent disabled:opacity-50"
                    >
                      {findChats.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                      Find my chat
                    </button>
                  </div>
                </Field>
                {chats && chats.length > 0 && (
                  <div className="space-y-1">
                    {chats.map((c) => (
                      <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm hover:bg-accent">
                        <input type="radio" name="tg-chat" checked={cfg.chatId === c.id} onChange={() => setCfg((x) => ({ ...x, chatId: c.id }))} />
                        <span className="text-foreground">{c.title}</span>
                        <span className="ml-auto font-mono text-xs text-muted-foreground">
                          {c.type} · {c.id}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
                <Field id="ch-chat" label="Chat ID" hint="Several chats: separate with commas.">
                  <input id="ch-chat" value={cfg.chatId ?? ''} onChange={set('chatId')} placeholder="e.g. 987654321 or -1001234567890" className={`${inputCls} font-mono`} />
                </Field>
              </>
            )}

            {type === 'WHATSAPP' && (
              <>
                <div className="flex gap-1 rounded-lg border border-border p-0.5 text-xs" role="radiogroup" aria-label="WhatsApp provider">
                  {(
                    [
                      ['meta', 'Meta WhatsApp Cloud API'],
                      ['twilio', 'Twilio'],
                    ] as const
                  ).map(([k, label]) => (
                    <button
                      key={k}
                      type="button"
                      role="radio"
                      aria-checked={cfg.provider === k}
                      onClick={() => setCfg((c) => ({ ...c, provider: k }))}
                      className={`flex-1 rounded-md px-2.5 py-1.5 font-medium ${cfg.provider === k ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {cfg.provider === 'twilio' ? (
                  <>
                    <Steps>
                      <li>
                        In the Twilio console open <b>Messaging → Try WhatsApp</b>. From each phone that should get alerts, send the <code>join …</code> code to the sandbox number.
                      </li>
                      <li>Copy the Account SID and Auth Token from the console home page.</li>
                    </Steps>
                    <Field id="ch-sid" label="Account SID">
                      <input id="ch-sid" value={cfg.accountSid ?? ''} onChange={set('accountSid')} placeholder="AC…" className={`${inputCls} font-mono`} />
                    </Field>
                    <Field id="ch-auth" label="Auth token">
                      <input id="ch-auth" type="password" autoComplete="off" value={cfg.authToken ?? ''} onChange={set('authToken')} className={inputCls} />
                    </Field>
                    <Field id="ch-from" label="From (Twilio WhatsApp number)" hint="The sandbox number is +14155238886.">
                      <input id="ch-from" value={cfg.from ?? ''} onChange={set('from')} placeholder="+14155238886" className={`${inputCls} font-mono`} />
                    </Field>
                  </>
                ) : (
                  <>
                    <Steps>
                      <li>
                        In <b>Meta for Developers</b> create an app with WhatsApp, and add your business phone number. Copy its <b>Phone number ID</b> and a permanent access token
                        (Business settings → System users).
                      </li>
                      <li>
                        Create a <b>Utility</b> message template, e.g. <code>server_alert</code>, with the body <code>IronWatch alert: {'{{1}}'}</code>. Once Meta approves it, alerts arrive at any time.
                      </li>
                    </Steps>
                    <Field id="ch-pnid" label="Phone number ID">
                      <input id="ch-pnid" value={cfg.phoneNumberId ?? ''} onChange={set('phoneNumberId')} placeholder="1234567890123456" className={`${inputCls} font-mono`} />
                    </Field>
                    <Field id="ch-token" label="Access token">
                      <input id="ch-token" type="password" autoComplete="off" value={cfg.accessToken ?? ''} onChange={set('accessToken')} placeholder="EAAG…" className={inputCls} />
                    </Field>
                    <div className="grid grid-cols-3 gap-3">
                      <div className="col-span-2">
                        <Field id="ch-tpl" label="Template name">
                          <input id="ch-tpl" value={cfg.templateName ?? ''} onChange={set('templateName')} placeholder="server_alert" className={`${inputCls} font-mono`} />
                        </Field>
                      </div>
                      <Field id="ch-lang" label="Language">
                        <input id="ch-lang" value={cfg.templateLanguage ?? ''} onChange={set('templateLanguage')} placeholder="en" className={`${inputCls} font-mono`} />
                      </Field>
                    </div>
                    {!cfg.templateName && (
                      <p className="flex gap-1.5 text-xs text-amber-600 dark:text-amber-400">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        Without a template, WhatsApp only delivers if the phone messaged your business number in the last 24 hours.
                      </p>
                    )}
                  </>
                )}
                <Field id="ch-to" label="Send to (WhatsApp numbers with country code)" hint="Several numbers: separate with commas.">
                  <input id="ch-to" value={cfg.to ?? ''} onChange={set('to')} placeholder="+91 98765 43210" className={`${inputCls} font-mono`} />
                </Field>
              </>
            )}

            {type === 'EMAIL' && (
              <>
                {setup?.emailConfigured ? (
                  <p className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Email is set up on the server; alerts come from {setup.emailFrom}.
                  </p>
                ) : (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
                    <p className="font-semibold">Email is not set up on the server yet</p>
                    <p className="mt-1">
                      In the backend <code>.env</code> set <code>SMTP_USER</code> to your Gmail address and <code>SMTP_PASSWORD</code> to a Gmail App Password (Google account → Security → 2-Step
                      Verification → App passwords), then restart the backend. You can add this channel now.
                    </p>
                  </div>
                )}
                <Field id="ch-to-mail" label="Send to" hint="Several addresses: separate with commas.">
                  <input id="ch-to-mail" value={cfg.to ?? ''} onChange={set('to')} placeholder="ops@example.com, oncall@example.com" className={inputCls} />
                </Field>
              </>
            )}

            {type === 'SLACK' && (
              <Field id="ch-slack" label="Slack webhook URL" hint="Slack → Apps → Incoming Webhooks → Add to a channel.">
                <input id="ch-slack" type="password" autoComplete="off" value={cfg.webhookUrl ?? ''} onChange={set('webhookUrl')} placeholder="https://hooks.slack.com/services/…" className={inputCls} />
              </Field>
            )}

            {type === 'WEBHOOK' && (
              <Field id="ch-url" label="Webhook URL" hint="IronWatch POSTs JSON with severity, title, message, server and rule.">
                <input id="ch-url" value={cfg.url ?? ''} onChange={set('url')} placeholder="https://…" className={inputCls} />
              </Field>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <Dialog.Close className="rounded-lg border border-border px-4 py-2 text-sm text-foreground hover:bg-accent">Cancel</Dialog.Close>
              <button
                type="submit"
                disabled={create.isPending}
                className="flex items-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-60"
              >
                {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                Save and send test
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
