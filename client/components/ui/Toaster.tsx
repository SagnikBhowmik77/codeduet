'use client';

import { Toaster as Sonner } from 'sonner';

// The toast container, in a file of its own so it loads without the dialog and menu code.
// Toasts are styled with the tokens. Use toast.success / toast.error from 'sonner'.

export function Toaster() {
  return (
    <Sonner
      position="bottom-right"
      offset={20}
      gap={10}
      closeButton
      toastOptions={{
        unstyled: true,
        classNames: {
          toast: 'group pointer-events-auto flex w-[356px] max-w-[calc(100vw-2rem)] items-start gap-3 rounded-xl border border-line-strong bg-overlay p-4 text-sm text-ink-100 shadow-float',
          title: 'font-medium',
          description: 'mt-0.5 text-[13px] text-ink-300',
          icon: 'mt-0.5 [&_svg]:size-4',
          success: '[&_[data-icon]]:text-success',
          error: '[&_[data-icon]]:text-red-300',
          warning: '[&_[data-icon]]:text-amber-300',
          info: '[&_[data-icon]]:text-accent',
          actionButton: 'ml-auto shrink-0 rounded-lg bg-ink-800 px-2.5 py-1 text-xs font-medium text-ink-100 hover:bg-ink-700',
          closeButton: 'absolute -left-2 -top-2 grid size-5 place-items-center rounded-full border border-line-strong bg-overlay text-ink-500 opacity-0 transition-opacity group-hover:opacity-100 [&_svg]:size-3',
        },
      }}
    />
  );
}
