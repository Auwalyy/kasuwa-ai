import { cva, type VariantProps } from 'class-variance-authority';
import type { ComponentProps } from 'react';
import { cn } from '@/lib/utils';

export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 rounded-lg font-semibold whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-60 [&_svg]:size-4',
  {
    variants: {
      variant: {
        primary: 'bg-brand hover:bg-brand-strong text-white',
        outline: 'border-line bg-surface hover:bg-canvas border',
        ghost: 'hover:bg-brand-soft',
        danger: 'text-danger hover:bg-danger-soft',
      },
      size: { sm: 'h-9 px-3 text-sm', md: 'h-11 px-5', icon: 'size-10' },
    },
    defaultVariants: { variant: 'primary', size: 'md' },
  },
);

interface Props extends ComponentProps<'button'>, VariantProps<typeof buttonVariants> {
  pending?: boolean;
}

export function Button({ className, variant, size, pending, disabled, type, ...props }: Props) {
  return (
    <button
      type={type ?? 'button'}
      className={cn(buttonVariants({ variant, size }), className)}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
      {...props}
    />
  );
}
