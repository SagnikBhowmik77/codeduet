'use client';

import * as DialogPrimitive from '@radix-ui/react-dialog';
import * as DropdownPrimitive from '@radix-ui/react-dropdown-menu';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { X } from 'lucide-react';
import { useT } from '@/lib/i18n';
import { cn } from './Button';

// Layers that float above the page: modal, bottom sheet, dropdown menu, tooltip, toasts.
// Built on Radix, so focus is trapped and returned, Escape closes, and screen readers are told.

const panelIn = 'data-[state=open]:animate-fade-up';

// ── Modal (and, on phones, the same thing as a bottom sheet) ──

export const Modal = DialogPrimitive.Root;
export const ModalTrigger = DialogPrimitive.Trigger;
export const ModalClose = DialogPrimitive.Close;

export function ModalContent({ title, description, children, className, sheet }: { title: React.ReactNode; description?: React.ReactNode; children?: React.ReactNode; className?: string; sheet?: boolean }) {
  const t = useT();
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-overlay bg-ink-950/70 backdrop-blur-sm data-[state=open]:animate-[fade-up_220ms_cubic-bezier(0.16,1,0.3,1)_both]" />
      <DialogPrimitive.Content
        className={cn(
          'fixed z-modal flex flex-col gap-4 border border-line-strong bg-overlay p-6 shadow-float outline-none',
          sheet
            ? 'inset-x-0 bottom-0 max-h-[85dvh] rounded-t-2xl pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:inset-x-auto sm:bottom-6 sm:right-6 sm:w-[400px] sm:rounded-2xl'
            : // Centred with inset + auto margins, not a translate: the open animation sets transform.
              'inset-0 m-auto h-fit max-h-[85dvh] w-[calc(100vw-2rem)] max-w-lg overflow-y-auto rounded-2xl',
          panelIn,
          className,
        )}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <DialogPrimitive.Title className="text-lg font-semibold tracking-heading">{title}</DialogPrimitive.Title>
            {description ? <DialogPrimitive.Description className="text-sm text-ink-300">{description}</DialogPrimitive.Description> : <DialogPrimitive.Description className="sr-only">{title}</DialogPrimitive.Description>}
          </div>
          <DialogPrimitive.Close aria-label={t('Close')} className="-m-1 grid size-8 shrink-0 place-items-center rounded-lg text-ink-500 transition-colors duration-fast hover:bg-ink-800 hover:text-ink-100">
            <X className="size-4" aria-hidden="true" />
          </DialogPrimitive.Close>
        </div>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

// ── Dropdown menu ──

export const Dropdown = DropdownPrimitive.Root;
export const DropdownTrigger = DropdownPrimitive.Trigger;
export const DropdownSeparator = () => <DropdownPrimitive.Separator className="my-1 h-px bg-line" />;
export const DropdownLabel = ({ children }: { children: React.ReactNode }) => <DropdownPrimitive.Label className="px-2.5 pb-1 pt-1.5 text-2xs font-semibold uppercase tracking-wider text-ink-500">{children}</DropdownPrimitive.Label>;

export function DropdownContent({ children, align = 'end', className }: { children: React.ReactNode; align?: 'start' | 'center' | 'end'; className?: string }) {
  return (
    <DropdownPrimitive.Portal>
      <DropdownPrimitive.Content align={align} sideOffset={8} className={cn('z-dropdown min-w-52 rounded-xl border border-line-strong bg-overlay p-1 shadow-float outline-none', panelIn, className)}>
        {children}
      </DropdownPrimitive.Content>
    </DropdownPrimitive.Portal>
  );
}

export function DropdownItem({ icon, shortcut, danger, children, className, ...props }: React.ComponentProps<typeof DropdownPrimitive.Item> & { icon?: React.ReactNode; shortcut?: string; danger?: boolean }) {
  return (
    <DropdownPrimitive.Item
      className={cn(
        'flex h-9 cursor-pointer select-none items-center gap-2.5 rounded-lg px-2.5 text-sm outline-none transition-colors duration-fast data-[disabled]:pointer-events-none data-[highlighted]:bg-ink-800 data-[disabled]:opacity-50 [&_svg]:size-4 [&_svg]:text-ink-500',
        danger ? 'text-red-300' : 'text-ink-100',
        className,
      )}
      {...props}
    >
      {icon}
      <span className="flex-1">{children}</span>
      {shortcut && <kbd className="kbd">{shortcut}</kbd>}
    </DropdownPrimitive.Item>
  );
}

// ── Tooltip (with an optional keyboard shortcut) ──

// Defined with the root layout's light client pieces (RootClient.tsx); exported here as well.

export function Tooltip({ content, shortcut, children, side = 'top' }: { content: React.ReactNode; shortcut?: string; children: React.ReactNode; side?: 'top' | 'bottom' | 'left' | 'right' }) {
  return (
    <TooltipPrimitive.Provider delayDuration={350} skipDelayDuration={150}>
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content side={side} sideOffset={8} className="z-tooltip flex items-center gap-2 rounded-lg border border-line-strong bg-overlay px-2.5 py-1.5 text-xs text-ink-100 shadow-float data-[state=delayed-open]:animate-fade-up">
          {content}
          {shortcut && <kbd className="kbd">{shortcut}</kbd>}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}

// ── Toasts (sonner), styled with the tokens. Use toast.success / toast.error from 'sonner'. ──

export { Toaster } from './Toaster';
