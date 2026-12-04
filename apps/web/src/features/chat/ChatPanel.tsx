import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { Avatar, EmptyState, IconButton, Inline, Input, Stack, Text, cx } from '../../design-system';
import { avatarSrc } from '../../lib/avatar';
import type { ChatMessage } from '../../lib/protocol';
import type { PendingChat } from '../../lib/store';

export interface ChatPanelProps {
  messages: ChatMessage[];
  pending: PendingChat[];
  meId: string | undefined;
  /** picture URL of a sender (initials when it returns undefined) */
  avatarOf?: (userId: string) => string | undefined;
  onSend: (body: string) => Promise<void> | void;
  onRetry?: (p: PendingChat) => void;
  onDismiss?: (p: PendingChat) => void;
  disabledReason?: string;
  className?: string;
}

const time = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

/** Message list + composer. Shows locally-queued ("sending…") messages until the server echoes them. */
export function ChatPanel({ messages, pending, meId, avatarOf, onSend, onRetry, onDismiss, disabledReason, className }: ChatPanelProps) {
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    if (stick.current) end.current?.scrollIntoView({ block: 'end' });
  }, [messages.length, pending.length]);

  const submit = (e: SyntheticEvent) => {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    setText('');
    stick.current = true;
    void Promise.resolve(onSend(body)).catch(() => undefined);
  };

  return (
    <div className={cx('flex min-h-0 flex-col', className)} data-testid="chat-panel">
      <div
        ref={list}
        role="log"
        aria-live="polite"
        aria-label="Chat messages"
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
        className="min-h-0 flex-1 overflow-y-auto p-3"
      >
        {messages.length === 0 && pending.length === 0 ? (
          <EmptyState title="No messages yet">Say hello to your table.</EmptyState>
        ) : (
          <Stack gap={3}>
            {messages.map((m) => {
              const mine = m.user_id === meId;
              return (
                <Inline key={m.id} gap={2} align="start" className={mine ? 'flex-row-reverse' : undefined} data-testid="chat-message">
                  <Avatar name={m.display_name || m.username} src={avatarOf?.(m.user_id) ?? avatarSrc(m.user_id, m.avatar_v)} size="sm" />
                  <Stack gap={0} className={cx('max-w-4/5 rounded-md border-2 px-3 py-2', mine ? 'border-primary/60 bg-primary/15' : 'border-line bg-surface-2')}>
                    <Inline gap={2} justify="between">
                      <Text size="2xs" tone="muted" weight="bold" truncate>
                        {m.display_name || m.username}
                      </Text>
                      <Text size="2xs" tone="faint">
                        {time(m.created_at)}
                      </Text>
                    </Inline>
                    <Text size="sm" className="whitespace-pre-wrap break-words">
                      {m.body}
                    </Text>
                  </Stack>
                </Inline>
              );
            })}
            {pending.map((p) => (
              <Inline key={p.client_msg_id} gap={2} align="start" className="flex-row-reverse" data-testid="chat-pending">
                <Stack gap={0} className={cx('max-w-4/5 rounded-md border-2 border-dashed px-3 py-2 opacity-80', p.failed ? 'border-danger' : 'border-line')}>
                  <Text size="sm" className="whitespace-pre-wrap break-words">
                    {p.body}
                  </Text>
                  <Inline gap={2}>
                    <Text size="2xs" tone={p.failed ? 'danger' : 'faint'}>
                      {p.failed ? 'Not sent' : 'Sending…'}
                    </Text>
                    {p.failed ? (
                      <>
                        <button type="button" className="min-h-8 text-2xs text-accent underline" onClick={() => onRetry?.(p)}>
                          Retry
                        </button>
                        <button type="button" className="min-h-8 text-2xs text-muted underline" onClick={() => onDismiss?.(p)}>
                          Dismiss
                        </button>
                      </>
                    ) : null}
                  </Inline>
                </Stack>
              </Inline>
            ))}
            <div ref={end} />
          </Stack>
        )}
      </div>
      <form onSubmit={submit} className="safe-bottom shrink-0 border-t-2 border-line p-3">
        <Inline gap={2}>
          <Input
            aria-label="Message"
            placeholder={disabledReason ?? 'Write a message…'}
            value={text}
            maxLength={500}
            onChange={(e) => setText(e.target.value)}
            enterKeyHint="send"
            autoComplete="off"
            data-testid="chat-input"
          />
          <IconButton icon="send" label="Send message" variant="primary" type="submit" disabled={!text.trim()} data-testid="chat-send" />
        </Inline>
      </form>
    </div>
  );
}

