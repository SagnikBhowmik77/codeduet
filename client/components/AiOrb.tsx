'use client';

import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';
import { cn } from './ui/Button';

// Redesign phase 5: the AI interviewer's presence. A calm violet sphere that breathes slowly while
// the AI is thinking (writing a question, a hint, or the score) and rests otherwise. Decorative:
// the words next to it say what is happening. With reduced motion it never moves.
export function AiOrb({ thinking = false, size = 64, className }: { thinking?: boolean; size?: number; className?: string }) {
  const reduce = useReducedMotion();
  // The server cannot know about reduced motion: render the still orb first, pulse once mounted.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const pulse = thinking && mounted && !reduce;
  return (
    <span aria-hidden="true" className={cn('relative inline-grid shrink-0 place-items-center', className)} style={{ width: size, height: size }}>
      {/* The glow behind it, brighter while it thinks. */}
      <motion.span
        className="absolute inset-[-18%] rounded-full bg-[radial-gradient(circle,rgb(var(--mentor)/0.55),transparent_68%)] blur-md"
        initial={false}
        animate={pulse ? { opacity: [0.35, 0.8, 0.35], scale: [0.92, 1.08, 0.92] } : { opacity: thinking ? 0.6 : 0.3, scale: 1 }}
        transition={pulse ? { duration: 2.4, repeat: Infinity, ease: 'easeInOut' } : { duration: 0.4 }}
      />
      {/* The sphere: light from the top left, deep violet below. */}
      <motion.span
        className="relative size-full rounded-full shadow-[inset_0_-6px_14px_rgb(0_0_0/0.35),0_6px_24px_-6px_rgb(var(--mentor)/0.6)]"
        style={{ background: 'radial-gradient(circle at 32% 28%, rgb(255 255 255 / 0.85), rgb(var(--mentor) / 0.95) 34%, rgb(var(--mentor) / 0.55) 62%, rgb(24 16 48) 100%)' }}
        initial={false}
        animate={pulse ? { scale: [1, 1.045, 1] } : { scale: 1 }}
        transition={pulse ? { duration: 2.4, repeat: Infinity, ease: 'easeInOut' } : { duration: 0.4 }}
      />
      {/* A soft ring that drifts outwards while it thinks. */}
      {pulse && (
        <motion.span
          className="absolute inset-0 rounded-full border border-accent/50"
          initial={{ opacity: 0.6, scale: 1 }}
          animate={{ opacity: 0, scale: 1.45 }}
          transition={{ duration: 2.4, repeat: Infinity, ease: 'easeOut' }}
        />
      )}
    </span>
  );
}
