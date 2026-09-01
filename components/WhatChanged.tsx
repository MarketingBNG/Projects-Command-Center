'use client';

// What moved since this browser last looked.
//
// The gap: the dashboard shows the CURRENT state and nothing else, so a task that was
// completed yesterday and a task that has sat open since May look identical, and a task
// that tipped into overdue overnight announces itself nowhere. The information exists —
// every task carries a status, a due date and a progress — but nobody was keeping
// yesterday's copy to compare against.
//
// So this keeps one: a compact fingerprint per task in localStorage, taken when someone
// looks, and diffed against the live set on the next visit.
//
// Deliberately per-browser and NOT server-side. It answers "what changed since *I* last
// looked", which is a different question for every person and has no correct shared
// answer — a server-side "last seen" would make a colleague's visit silence your digest.
// It also means: no digest on a fresh browser (there is no baseline to compare, and
// inventing one would report every task as new), and none at all in a private window.

import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowRight, X } from 'lucide-react';
import { MOVE, when } from '@/lib/motion';
import { isOverdue } from '@/lib/format';
import type { Task } from '@/lib/types';
import { useNowMinute } from '@/lib/use-now';

/** One task, small enough that 2,300 of them fit comfortably in localStorage. */
interface Mark { s: string; d: string; p: number }
type Baseline = { at: number; marks: Record<string, Mark> };

const KEY = 'seen-baseline-v1';

/** Below this, "since you last looked" is really "since a minute ago" — a digest that
 *  reports on a page refresh trains people to dismiss it without reading. */
const MIN_GAP_MS = 30 * 60 * 1000;

function readBaseline(): Baseline | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const b = JSON.parse(raw) as Baseline;
    return b && typeof b.at === 'number' && b.marks ? b : null;
  } catch { return null; }
}

function writeBaseline(tasks: Task[]) {
  try {
    const marks: Record<string, Mark> = {};
    for (const t of tasks) {
      marks[t.zohoTaskId] = { s: String(t.status || ''), d: String(t.dueDate || ''), p: t.progress || 0 };
    }
    localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), marks } satisfies Baseline));
  } catch { /* no digest next time; nothing else breaks */ }
}

interface Change { kind: 'done' | 'newlyOverdue' | 'appeared' | 'moved'; task: Task }

export default function WhatChanged({ tasks }: { tasks: Task[] }) {
  const still = useReducedMotion();
  const [baseline] = useState<Baseline | null>(() => readBaseline());
  // Both the MIN_GAP_MS check and the "N hours ago" line read the clock during render.
  // To the minute is plenty for a digest measured in hours. See lib/use-now.ts.
  const now = useNowMinute();
  const [dismissed, setDismissed] = useState(false);

  // Read ONCE per mount, before anything is written — otherwise the effect that stamps
  // the new baseline would be the thing the diff compares against, and the digest would
  // always be empty.
  //
  // A lazy initialiser rather than a mount effect. The effect version rendered the digest
  // with no baseline (so: nothing to report) and then re-rendered with it a pass later,
  // which is both a wasted render and a flash of the wrong answer. Safe to read storage
  // here because this component never renders on the server — AppShell mounts only once
  // useSession() reports a session — and readBaseline() is wrapped against blocked storage.

  // Stamped only once there is a real set to stamp. Writing on an empty first render
  // would record "the portal has no tasks" as the baseline and then report all 2,266 as
  // new on the next visit.
  useEffect(() => {
    if (!tasks.length) return;
    const id = setTimeout(() => writeBaseline(tasks), 4000);
    return () => clearTimeout(id);
  }, [tasks]);

  const changes = useMemo(() => {
    if (!baseline || !tasks.length) return [];
    if (now - baseline.at < MIN_GAP_MS) return [];
    const out: Change[] = [];
    for (const t of tasks) {
      const was = baseline.marks[t.zohoTaskId];
      const nowOverdue = isOverdue(t.dueDate, t.progress);
      if (!was) {
        // Only dated or in-progress arrivals are worth naming. In a portal where 89% of
        // tasks arrive with no date and no progress, reporting every one of them would
        // be a digest of noise.
        if (t.dueDate || (t.progress || 0) > 0) out.push({ kind: 'appeared', task: t });
        continue;
      }
      const wasDone = was.s === 'done' || was.p >= 100;
      const isDone = String(t.status) === 'done' || (t.progress || 0) >= 100;
      if (!wasDone && isDone) { out.push({ kind: 'done', task: t }); continue; }
      if (isDone) continue;
      // "Newly overdue" is computed against the RECORDED due date, not merely the clock:
      // a task can tip over because time passed, or because someone moved its date into
      // the past. Both are worth surfacing and both are caught here.
      const wasOverdue = was.d ? isOverdue(was.d, was.p) : false;
      if (!wasOverdue && nowOverdue) { out.push({ kind: 'newlyOverdue', task: t }); continue; }
      if (was.d !== String(t.dueDate || '')) out.push({ kind: 'moved', task: t });
    }
    return out;
  }, [baseline, tasks, now]);

  const counts = useMemo(() => ({
    done: changes.filter((c) => c.kind === 'done').length,
    newlyOverdue: changes.filter((c) => c.kind === 'newlyOverdue').length,
    appeared: changes.filter((c) => c.kind === 'appeared').length,
    moved: changes.filter((c) => c.kind === 'moved').length,
  }), [changes]);

  if (dismissed || !changes.length || !baseline) return null;

  const ago = Math.round((now - baseline.at) / 3600000);
  const parts: { label: string; tone: string }[] = [];
  if (counts.newlyOverdue) parts.push({ label: `${counts.newlyOverdue} newly overdue`, tone: 'text-[var(--gl-red)]' });
  if (counts.done) parts.push({ label: `${counts.done} completed`, tone: 'text-[var(--gl-green)]' });
  if (counts.appeared) parts.push({ label: `${counts.appeared} new`, tone: 'text-[var(--gl-link)]' });
  if (counts.moved) parts.push({ label: `${counts.moved} rescheduled`, tone: 'text-[var(--gl-sub)]' });

  return (
    <AnimatePresence initial={false}>
      <motion.div
        initial={still ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={when(still, MOVE)}
        className="mb-[14px] flex flex-wrap items-center gap-x-3 gap-y-1.5
          rounded-[var(--radius2)] border border-[var(--gl-line)] border-l-[3px]
          border-l-[var(--gl-acc)] bg-[var(--gl-card)] gl-blur px-[14px] py-2.5"
      >
        <span className="text-[11px] uppercase tracking-[0.06em] text-[var(--gl-sub)]">
          Since you last looked{ago >= 1 ? ` · ${ago}h` : ''}
        </span>
        {parts.map((p) => (
          <span key={p.label} className={`text-[12px] font-semibold ${p.tone}`}>{p.label}</span>
        ))}
        <span className="flex-1" />
        {/* The newly-overdue rows are the only ones worth a jump: completed work needs no
            action, and new arrivals are already at the top of their own views. */}
        {counts.newlyOverdue > 0 && (
          <span className="flex items-center gap-1 text-[11px] text-[var(--gl-sub)]">
            <ArrowRight size={11} />
            check Pending / Overdue
          </span>
        )}
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss"
          className="grid size-5 cursor-pointer appearance-none place-items-center
            rounded-[var(--radius)] border-0 bg-transparent p-0 text-[var(--gl-sub)]
            transition-colors hover:bg-[var(--gl-soft)] hover:text-[var(--gl-ink)]"
        >
          <X size={12} />
        </button>
      </motion.div>
    </AnimatePresence>
  );
}
