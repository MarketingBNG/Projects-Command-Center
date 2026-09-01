'use client';

// The .form-row replacement: one labelled control, on shadcn's Label/Input/Textarea
// dressed in the app's tokens.
//
// Reproduces .form-row exactly — 11px uppercase label with .06em tracking on --text3,
// full-width --bg3 control on a --border hairline at --radius, border turning --accent
// on focus, 13px text, textarea min-height 70px and vertical-only resize, 13px gap
// below each row.
//
// This only works because globals.css now puts the legacy rules in @layer legacy,
// BELOW utilities. The first attempt at this component was written while those rules
// were unlayered, which meant they outranked every utility here and the dialog
// rendered with no spacing, a collapsed input and bare-text buttons. If someone
// un-layers globals.css, this breaks again in exactly that way.
//
// What it fixes beyond styling: every .form-row was a bare <label> beside a bare
// <input> with no htmlFor and no id, so clicking "Due date" did not focus the field and
// a screen reader announced an unlabelled edit box. useId() pairs them here so a call
// site cannot forget.
//
// SelectField no longer wraps a native <select>. That note used to say Radix's Select was
// rejected because swapping a 4-option native picker for a portalled one would change the
// UI rather than preserve it — still true, and Radix is still not what is used. What
// changed is that the native popup cannot be themed to match glass at all (spec §6), so
// preserving it stopped being an option. It is components/ui/listbox.tsx now: inline, not
// portalled, so it still opens inside the dialog that contains it.

import { useId } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Listbox, type Option } from '@/components/ui/listbox';
import { cn } from '@/lib/utils';

/** Shared control skin, matching `.form-row input, .form-row select, .form-row textarea`. */
const CONTROL = 'w-full rounded-[var(--radius)] border border-[var(--gl-line)] '
  + 'bg-[var(--gl-soft)] px-3 py-2 text-[13px] text-[var(--gl-ink)] shadow-none '
  + 'transition-[border-color] duration-150 placeholder:text-[var(--gl-sub)] '
  + 'focus-visible:border-[var(--gl-acc)] focus-visible:ring-0 focus-visible:outline-none';

export function FieldLabel({ htmlFor, children }: { htmlFor?: string; children: React.ReactNode }) {
  return (
    <Label
      htmlFor={htmlFor}
      className="mb-[5px] block text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--gl-sub)]"
    >
      {children}
    </Label>
  );
}

/** Label plus arbitrary children, for rows that are not a plain control — the project
 *  picker, mainly. The 13px bottom margin is .form-row's. */
export function Field({ label, htmlFor, className, children }: {
  label: React.ReactNode;
  htmlFor?: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={cn('mb-[13px]', className)}>
      <FieldLabel htmlFor={htmlFor}>{label}</FieldLabel>
      {children}
    </div>
  );
}

/**
 * A control with the .form-row skin but NO label or wrapper, for use inside a Field
 * that supplies its own label — the project picker is the only such case today.
 *
 * This exists because of a real bug: the picker's search box was a bare <input> that
 * got its full width purely from `.form-row input { width: 100% }`. Replacing the
 * .form-row wrapper with <Field> removed that rule and gave the input nothing back, so
 * it collapsed to its default intrinsic width — about a third of the dialog. Anything
 * nested inside a Field needs this, not a raw element.
 */
export function ControlInput({
  className, ...props
}: React.ComponentProps<typeof Input>) {
  return <Input className={cn(CONTROL, 'h-auto', className)} {...props} />;
}

export function TextField({
  label, className, ...props
}: React.ComponentProps<typeof Input> & { label: React.ReactNode }) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id}>
      {/* h-auto undoes shadcn's fixed h-9: the legacy control was sized by its padding
          and font, and a hard height makes it a pixel taller than the ones beside it. */}
      <Input id={id} className={cn(CONTROL, 'h-auto', className)} {...props} />
    </Field>
  );
}

export function TextAreaField({
  label, className, ...props
}: React.ComponentProps<typeof Textarea> & { label: React.ReactNode }) {
  const id = useId();
  return (
    <Field label={label} htmlFor={id}>
      <Textarea id={id} className={cn(CONTROL, 'min-h-[70px] resize-y', className)} {...props} />
    </Field>
  );
}

/**
 * A labelled picker. Takes `options` rather than <option> children, because the listbox
 * needs the label text as a string to render the closed trigger — children would give it
 * React nodes it cannot put inside a button.
 *
 * `label` doubles as the accessible name of the control, so the two cannot drift.
 */
export function SelectField({
  label, value, options, onChange, className,
}: {
  label: string;
  value: string;
  options: Option[];
  onChange: (v: string) => void;
  className?: string;
}) {
  return (
    <Field label={label}>
      <Listbox
        value={value}
        options={options}
        onChange={onChange}
        ariaLabel={label}
        className={cn('w-full justify-between', className)}
      />
    </Field>
  );
}
