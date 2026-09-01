'use client';

// Shown in place of the task views while the portal index is being built, and when
// that build fails.
//
// A silent 15-minute wait reads as a broken page, so this states what is happening,
// why it takes as long as it does, and how far along it is. The wait is Zoho's rate
// window, not our slowness, and saying so is the difference between "this is broken"
// and "this is working".
//
// It deliberately does NOT render an empty task list underneath. On this dashboard an
// empty list means "this person has no work", which is a claim about a colleague — it
// must never be a side effect of missing data.

import type { SweepProgress } from '@/lib/sweep';
import { ActionButton } from '@/components/ui/action';

export function IndexBuilding({ progress }: { progress: SweepProgress }) {
  return (
    <div className="px-5 py-[50px] text-center text-[var(--gl-sub)]" style={{ paddingTop: 70 }}>
      <div className="mb-2.5 text-[42px]">🗂️</div>
      <div className="mb-1.5 text-[15px] font-semibold text-[var(--gl-sub)]">
        {progress.waiting ? 'Another session is building the index' : 'Building the task index'}
      </div>
      <div style={{ maxWidth: 520, margin: '0 auto', lineHeight: 1.7 }}>
        {progress.waiting ? (
          <>Someone else signed in first and their session is doing the work. This will
          pick up their result automatically — nothing to do.</>
        ) : (
          <>Reading every task in the Zoho portal once, so nobody&apos;s browser has to.
          This happens on the first sign-in after a couple of quiet days and takes about
          10–15 minutes — almost all of it deliberate waiting, to stay inside Zoho&apos;s
          rate limit. You can leave this tab open and come back.</>
        )}
      </div>

      {progress.found > 0 && (
        <div style={{ marginTop: 18, fontFamily: 'var(--mono)', fontSize: 13, color: 'var(--gl-acc)' }}>
          {progress.found.toLocaleString()} tasks found
          {progress.chunk > 0 && <span style={{ color: 'var(--gl-sub)' }}> · pass {progress.chunk}</span>}
        </div>
      )}

      <div style={{ marginTop: 14, display: 'flex', justifyContent: 'center' }}>
        <span className="sb-pulse" />
      </div>
    </div>
  );
}

export function IndexFailed({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div className="px-5 pb-[50px] pt-[70px] text-center text-[var(--gl-sub)]">
      <div className="mb-2.5 text-[42px]">⚠️</div>
      <div className="mb-1.5 text-[15px] font-semibold text-[var(--gl-sub)]">
        The task index could not be built
      </div>
      <div style={{ maxWidth: 520, margin: '0 auto', lineHeight: 1.7 }}>
        {error}
      </div>
      <div style={{ maxWidth: 520, margin: '14px auto 0', lineHeight: 1.7, fontSize: 12, color: 'var(--gl-sub)' }}>
        Nothing is shown rather than a partial list — a short list here would look like
        a quiet week rather than a failed read. If retrying does not help,
        open <a href="/api/health" target="_blank" rel="noopener noreferrer" style={{ color: 'var(--gl-acc)' }}>/api/health</a>;
        its <code style={{ fontFamily: 'var(--mono)' }}>verdict</code> says what to do next.
      </div>
      <ActionButton look="primary" className="mt-[18px]" onClick={onRetry}>Try again</ActionButton>
    </div>
  );
}
