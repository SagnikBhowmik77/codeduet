'use client';

import { useCallback, useRef, useState } from 'react';
import { useT } from '@/lib/i18n';
import { Button } from './Button';
import { Field, Textarea } from './Field';
import { Modal, ModalContent } from './Overlay';

// "Are you sure?" and "why?" as part of the page, in place of the browser's own confirm and prompt
// boxes. const { confirm, askReason, dialog } = useAsk(); render {dialog} once, then
//   if (!(await confirm({ title, action, danger: true }))) return;
//   const reason = await askReason({ title, label, action });   // null when cancelled
// The caller translates the text. Escape, the backdrop and Cancel all mean no.

type Base = { title: string; description?: string; action: string; danger?: boolean };
type Request = Base & { label?: string; initial?: string; resolve: (value: string | null) => void };

export function useAsk() {
  const tr = useT();
  const [request, setRequest] = useState<Request | null>(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const pending = useRef<Request | null>(null);

  const start = useCallback((r: Omit<Request, 'resolve'>) => {
    pending.current?.resolve(null);
    return new Promise<string | null>((resolve) => {
      const next = { ...r, resolve };
      pending.current = next;
      setText(r.initial ?? '');
      setRequest(next);
      setOpen(true);
    });
  }, []);
  const confirm = useCallback((r: Base) => start(r).then((v) => v !== null), [start]);
  const askReason = useCallback((r: Base & { label: string; initial?: string }) => start(r), [start]);

  function finish(value: string | null) {
    pending.current?.resolve(value);
    pending.current = null;
    setOpen(false);
  }

  const dialog = (
    <Modal open={open} onOpenChange={(o) => !o && finish(null)}>
      {request && (
        <ModalContent title={request.title} description={request.description} className="max-w-md">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              finish(request.label ? text.trim() : '');
            }}
            className="flex flex-col gap-4"
          >
            {request.label && (
              <Field label={request.label}>
                <Textarea autoFocus required maxLength={500} rows={3} value={text} onChange={(e) => setText(e.target.value)} />
              </Field>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => finish(null)}>
                {tr('Cancel')}
              </Button>
              <Button type="submit" variant={request.danger ? 'danger' : 'primary'} disabled={Boolean(request.label) && !text.trim()}>
                {request.action}
              </Button>
            </div>
          </form>
        </ModalContent>
      )}
    </Modal>
  );
  return { confirm, askReason, dialog };
}
