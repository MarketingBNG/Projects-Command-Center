// The sample-data fixture. Port of getMockTasks (public/index.html:914, v27.46b).
//
// WHY IT EXISTS: the live build never shows an empty screen. This fixture is used when there
// is no real data to show — on localhost, when the Zoho token has expired, or before the first
// sweep completes — and it earns its place three times over. It makes the app demonstrable
// without exposing a single real client name; it gives a new joiner something to look at before
// their access is granted; and it turns a token problem into a visibly-sample board rather than
// a blank page.
//
// EVERY CLIENT NAME HERE IS FICTIONAL, and that is a hard rule rather than a nicety. This
// fixture can surface IN PRODUCTION during a token-expiry fallback, not only on localhost, so
// it must never show fabricated statuses and overdue dates against a real client's name.
//
// The owner names ARE real roster people, because the fixture has to exercise real scoping,
// grouping and per-person rules. Purvi Gandhi carries 13 tasks deliberately, to exercise the
// per-person cap; the rest are spread across teams, statuses, priorities and due dates so every
// tab and every sort option has something to show.
//
// ONE DELIBERATE DIFFERENCE FROM THE LIVE BUILD (specified in the handover brief): there, the
// fallback is silent and sample data can be mistaken for real data. Here it is always announced
// — see components/DemoBanner.tsx and the `isSample` flag in the store. A dashboard that
// quietly shows fiction is worse than one that shows nothing.

import type { Task } from './types.ts';

/** Sample tasks, dated relative to now so the day views are never empty. */
export function getMockTasks(now: Date = new Date()): Task[] {
  const iso = (d: number | Date) => new Date(d).toISOString().split('T')[0];
  const td = iso(now);
  const tm = iso(+now + 86400000);
  const ago = (n: number) => iso(+now - n * 86400000);
  const plus = (n: number) => iso(+now + n * 86400000);

  const mk = (
    id: string, name: string, account: string, ownerName: string,
    status: string, priority: string, progress: number, dueDate: string,
  ): Task => ({
    id, zohoTaskId: id, name, status, zohoStatus: status, progress,
    dueDate, ownerName, ownerId: '', ownerZpuid: '', priority,
    description: '', account, project: account,
    zohoProjectId: 'mock', zohoUrl: '', dirty: false, pendingCreate: false,
    // Owners is what every v28+ reader uses (estimates, capacity, the timer). Left as a
    // single owner with NO estimate on purpose: the committed-hours strip must stay dormant
    // on sample data rather than inventing plausible-looking hours.
    owners: [{ email: '', name: ownerName, zpuid: '', work: '' }],
  });

  return [
    // ── CFO 3 · Simran ─────────────────────────────────────────────
    mk('m001', 'Team review — CFO deliverables May', 'CFO Operations', 'Simran Teckchandani', 'inprogress', 'High', 70, td),
    mk('m002', 'Accounts reconciliation sign-off', 'Acme Corp', 'Simran Teckchandani', 'open', 'Medium', 0, tm),
    mk('m003', 'Data entry — Globex May', 'Globex Consulting', 'Darshan Surana', 'open', 'Low', 0, td),
    mk('m004', 'Invoice processing — Contoso', 'Contoso Ltd', 'Darshan Surana', 'inprogress', 'Medium', 25, tm),
    mk('m005', 'Books Reconciliation 2025', 'Northwind Foods', 'Darshan Surana', 'review', 'None', 80, ago(2)),
    mk('m006', 'Payables reconciliation — Umbrella', 'Umbrella Agro', 'Dimple Rajola', 'open', 'Medium', 0, td),
    mk('m007', 'TDS entries — Vandelay May', 'Vandelay Foods', 'Dimple Rajola', 'open', 'Low', 0, ago(1)),
    // ── CFO 3 · Khemchand ──────────────────────────────────────────
    mk('m008', 'Team review — accounts closure May', 'CFO Operations', 'Khemchand', 'inprogress', 'High', 70, td),
    mk('m009', 'Client billing reconciliation — Q1', 'CFO Operations', 'Khemchand', 'open', 'Medium', 0, tm),
    mk('m010', 'GST filing support — Initech', 'Initech Pharma', 'Megha Jain', 'open', 'High', 0, ago(2)),
    mk('m011', 'Vendor payment tracking — May', 'CFO Operations', 'Megha Jain', 'inprogress', 'Medium', 45, td),
    mk('m012', 'MIS report — client portfolio May', 'CFO Operations', 'Shreya Jain', 'open', 'Medium', 0, td),
    mk('m013', 'Expense report compilation — Q1', 'CFO Operations', 'Shreya Jain', 'inprogress', 'Medium', 50, tm),
    // ── CFO 3 · Manish — Purvi carries 13, to exercise the per-person cap ──
    mk('m014', 'Team review — Manish book May', 'CFO Operations', 'Manish Thakur', 'inprogress', 'High', 60, td),
    mk('m015', 'Books review — Acme Corp', 'Acme Corp', 'Purvi Gandhi', 'open', 'Medium', 0, td),
    mk('m016', 'Accounts review — Hooli 2025', 'Hooli Software', 'Purvi Gandhi', 'inprogress', 'High', 40, td),
    mk('m017', 'AR reconciliation — Soylent', 'Soylent Corp', 'Purvi Gandhi', 'open', 'Low', 0, tm),
    mk('m018', 'Corporate Federal return — Wayne', 'Wayne Health', 'Purvi Gandhi', 'review', 'High', 90, ago(1)),
    mk('m019', 'Bank reconciliation — Stark Q1', 'Stark & Co', 'Purvi Gandhi', 'inprogress', 'Medium', 60, ago(3)),
    mk('m020', 'Books Finalization FY 2025-26', 'Wonka Ltd', 'Purvi Gandhi', 'open', 'High', 10, tm),
    mk('m021', '1099 filing — Cyberdyne', 'Cyberdyne Inc', 'Purvi Gandhi', 'open', 'Medium', 0, plus(3)),
    mk('m022', 'Sales tax return — Massive Dynamic', 'Massive Dynamic', 'Purvi Gandhi', 'open', 'Low', 0, plus(5)),
    mk('m023', 'Payroll processing — Wayne May', 'Wayne Health', 'Purvi Gandhi', 'inprogress', 'High', 30, td),
    mk('m024', 'Stock working 2025 — Bluth Co', 'Bluth Company', 'Purvi Gandhi', 'open', 'High', 0, ago(4)),
    mk('m025', 'Drake tax return reviewed — Prestige', 'Prestige WW', 'Purvi Gandhi', 'review', 'Medium', 75, tm),
    // Deliberately undated — the "no due date" bucket and the unscheduled flag need one.
    mk('m026', 'Books & Drake reviewed — Gekko', 'Gekko Brands', 'Purvi Gandhi', 'open', 'None', 0, ''),
    mk('m027', 'Corp Tax — Dunder Mifflin 2025', 'Dunder Mifflin', 'Purvi Gandhi', 'open', 'Medium', 0, plus(2)),
    mk('m028', 'Corp Tax — Sterling Cooper', 'Sterling Cooper', 'Aman Sharma', 'open', 'Low', 0, tm),
    mk('m029', 'FICA correction — Form 941-X batch', 'Payroll', 'Aman Sharma', 'open', 'High', 0, ago(1)),
    mk('m030', 'Books review — Pied Piper', 'Pied Piper Inc', 'Krishna Hasnani', 'open', 'Low', 0, td),
    mk('m031', 'TPT Registration filing — Massive Dyn', 'Massive Dynamic', 'Krishna Hasnani', 'inprogress', 'High', 30, td),
    // ── Digital Marketing ──────────────────────────────────────────
    mk('m032', 'LinkedIn content calendar — June', 'Digital Marketing', 'Shweta Ramani', 'inprogress', 'High', 60, td),
    mk('m033', 'Meta ad campaign — brand Q2', 'Digital Marketing', 'Shweta Ramani', 'open', 'High', 0, tm),
    mk('m034', 'Website blog — DTAA explained', 'Digital Marketing', 'Dakshita Tanwar', 'inprogress', 'Medium', 80, td),
    mk('m035', 'SEO audit — company site', 'Digital Marketing', 'Dakshita Tanwar', 'open', 'Low', 0, plus(4)),
    mk('m036', 'Email campaign — NRI tax filing', 'Digital Marketing', 'Tanisha Murkya', 'open', 'Medium', 0, plus(2)),
    // ── Automation ─────────────────────────────────────────────────
    mk('m037', 'Zoho Flow — enrichment webhook', 'Automation', 'Lakshya Dadhich', 'inprogress', 'Medium', 55, tm),
    mk('m038', 'Book keeping — Stark Consulting', 'Stark Consulting', 'Lakshya Dadhich', 'open', 'Low', 0, ''),
    // ── Leadership ─────────────────────────────────────────────────
    mk('m039', 'Quarterly partner review — portfolio', 'Firm-wide', 'Nidhi Jain', 'open', 'High', 0, plus(1)),
  ];
}

/**
 * Should sample data stand in for the real thing?
 *
 * Only on localhost, and only when explicitly allowed. It is deliberately NOT enabled by a
 * failed fetch in production: on the live build the fallback is silent, and the brief's
 * instruction is that sample data must always announce itself. Here it announces itself AND is
 * confined to development, so no production screen can ever quietly show fiction.
 *
 * To use it against a real deployment, set NEXT_PUBLIC_ALLOW_SAMPLE_DATA — a deliberate,
 * visible act rather than a silent degradation.
 */
export function sampleDataAllowed(hostname: string): boolean {
  if (process.env.NEXT_PUBLIC_ALLOW_SAMPLE_DATA === '1') return true;
  return ['localhost', '127.0.0.1', ''].includes(hostname);
}
