import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

// The class merger every shadcn component imports: clsx flattens conditionals,
// twMerge resolves Tailwind conflicts so a caller's `px-6` beats a variant's `px-4`.
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
