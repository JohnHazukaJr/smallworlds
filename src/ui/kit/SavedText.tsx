import { useEffect, useId, useRef, useState } from 'react';
import { TextArea, TextInput } from './Field';
import { cx } from './variants';

/** A field that saves when you leave it. A required one left empty goes back to what it was. */
export function SavedText({ label, value, max, long, snug, required, bare, className, onSave }: {
  label: string; value: string; max: number; long?: boolean; required?: boolean;
  /** As tall as what is written in it. */
  snug?: boolean;
  /** The label is only read aloud: what the field is, is plain from where it stands. */
  bare?: boolean;
  className?: string;
  onSave: (text: string) => void;
}) {
  const [text, setText] = useState(value);
  const id = useId();
  useEffect(() => setText(value), [value]);
  const leave = () => {
    const next = text.trim().slice(0, max);
    if (required && !next) setText(value);
    else if (next !== value.trim()) onSave(next);
  };
  // Closing what it stands in, or going to another screen, is leaving it too.
  const last = useRef(leave);
  last.current = leave;
  useEffect(() => () => last.current(), []);
  const field = { id, value: text, maxLength: max, onBlur: leave, ...(bare ? { 'aria-label': label } : {}) };
  return (
    <div className={cx('flex flex-col gap-2', className)}>
      {!bare && <label htmlFor={id} className="text-sm font-medium text-fg">{label}</label>}
      {long || snug
        ? <TextArea {...field} snug={snug} onChange={(e) => setText(e.target.value)} />
        : <TextInput {...field} onChange={(e) => setText(e.target.value)} />}
    </div>
  );
}
