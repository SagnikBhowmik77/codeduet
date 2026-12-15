'use client';

import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import { clsx, type ClassValue } from 'clsx';
import { Loader2 } from 'lucide-react';
import { forwardRef } from 'react';
import { twMerge } from 'tailwind-merge';

// Joins class names and lets a later Tailwind class win over an earlier one.
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Buttons. One primary action per area; the rest are secondary or ghost. A button says what it
// does ("Start session", "Copy invite link"). Loading keeps the width and shows a spinner.
export const buttonVariants = cva(
  'relative inline-flex shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-xl font-medium transition-[background-color,border-color,color,box-shadow,transform,opacity] duration-fast ease-out active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'bg-accent text-ink-950 shadow-glow-sm hover:bg-accent-hover hover:shadow-glow',
        secondary: 'border border-line-strong bg-ink-800/60 text-ink-100 shadow-highlight hover:border-ink-500/60 hover:bg-ink-800',
        ghost: 'text-ink-300 hover:bg-ink-800 hover:text-ink-100',
        outline: 'border border-line-strong text-ink-100 hover:border-accent/60 hover:text-accent',
        danger: 'border border-red-400/40 bg-red-400/10 text-red-300 hover:bg-red-400/20',
        link: 'h-auto px-0 text-accent underline-offset-4 hover:underline active:scale-100',
      },
      size: {
        sm: 'h-8 px-3 text-[13px] touch:h-11',
        md: 'h-10 px-4 text-sm touch:h-11',
        lg: 'h-12 px-6 text-[15px]',
        icon: 'h-10 w-10 touch:h-11 touch:w-11',
        'icon-sm': 'h-8 w-8 rounded-lg touch:h-11 touch:w-11',
      },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> &
  VariantProps<typeof buttonVariants> & {
    // Render the child (a Link) with the button's look instead of a <button>.
    asChild?: boolean;
    loading?: boolean;
  };

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button({ className, variant, size, asChild, loading, disabled, children, ...props }, ref) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp ref={ref} className={cn(buttonVariants({ variant, size }), className)} disabled={asChild ? undefined : disabled || loading} aria-busy={loading || undefined} {...props}>
      {asChild ? (
        children
      ) : (
        <>
          {loading && (
            <span className="absolute inset-0 grid place-items-center">
              <Loader2 className="animate-spin" aria-hidden="true" />
            </span>
          )}
          {/* Transparent, not hidden, while loading: the label stays the button's name for screen readers. */}
          <span className={cn('inline-flex items-center gap-2', loading && 'opacity-0')}>{children}</span>
        </>
      )}
    </Comp>
  );
});
