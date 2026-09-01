# BNG Command Center — UI Revamp Spec

Handoff spec for porting the glass revamp into `bng-command-center` (Next.js 15 · Tailwind v4 · shadcn).

The prototype lives at `BNG Command Center (Revamp).dc.html`. Everything below is lifted from it verbatim. Do not re-derive values.

---

## 0. Constraints from the existing codebase

`app/globals.css` opens with a header declaring the legacy `--bg / --text / --accent / --bg2…` tokens a **byte-for-byte visual contract**, sitting in an explicit `legacy` layer:

```
@layer theme, base, legacy, components, utilities;
```

Two rules that follow from this:

1. **Do not edit or reuse legacy token names.** The revamp gets its own `--gl-*` namespace, exactly as shadcn got `--sc-*`. The comment in that file documents what happened when two vocabularies collided on `--accent`; don't repeat it.
2. **Tailwind Preflight is not imported.** Native inputs, buttons and scrollbars are styled by element selector. Any converted component must drop its old class name rather than mix legacy classes with utilities.

The revamp tokens go in an **unlayered `:root`** block (same as `--sc-*`), or in `@layer theme` if you want utilities to be able to override them.

---

## 1. Theme model

Two themes only: **Glass** (light) and **Glass dark**. There is no flat/non-glass variant.

The prototype currently hardcodes `<html class="dark">` in the app. Both themes need a real switch — recommend `data-theme="glass" | "glassdark"` on `<html>`, with `dark` retained on `glassdark` so shadcn's `dark:` utilities still resolve.

Three orthogonal runtime axes, all persisted per user:

| Axis | Values | Default |
|---|---|---|
| `theme` | `glass`, `glassdark` | `glass` |
| `accent` | hex from a fixed 5-swatch set | `#F6D465` |
| `ambience` | `off`, `time`, `work` | `off` |
| `solidSurfaces` | boolean ("Reduce transparency") | `false` |

`accent` participates in `color-mix()` inside the canvas gradients, so it cannot be a plain CSS variable swap on a static gradient — see §3.

### Accent swatches

```
#F6D465   #C9DBB2   #BFD7EA   #F2B8A0   #A78BFA
```

All five are pale by design. `pillFg` is therefore a fixed dark ink `#1D1B16`, not white — accented surfaces use the accent straight with dark text.

---

## 2. Tokens

Prefix everything `--gl-`. `$acc` below is the live accent value.

### 2.1 Glass (light)

```css
:root[data-theme='glass'] {
  --gl-acc: #F6D465;              /* replaced at runtime */
  --gl-card:      rgba(255,255,255,.55);
  --gl-soft:      rgba(124,92,224,.08);
  --gl-ink:       #3A3654;
  --gl-sub:       #756F92;
  --gl-mut:       #A8A3BF;
  --gl-on-canvas: #514B70;        /* text directly on the gradient, not on a card */
  --gl-line:      rgba(255,255,255,.75);
  --gl-line2:     rgba(124,92,224,.28);
  --gl-acc-soft:  color-mix(in oklab, var(--gl-acc) 33%, transparent);  /* was $acc55 */
  --gl-pill-bg:   var(--gl-acc);
  --gl-pill-fg:   #1D1B16;
  --gl-nav-bg:    rgba(255,255,255,.5);
  --gl-shadow:    0 8px 32px rgba(101,78,190,.16);
  --gl-link:      #7C5CE0;
  --gl-blur:      18px;

  --gl-red:#E36587; --gl-amber:#DFA63E; --gl-green:#5FBF87;
  --gl-purple:#9D7BEA; --gl-blue:#6D93E8; --gl-cyan:#57BFD4; --gl-orange:#E8935A;
}
```

### 2.2 Glass dark

```css
:root[data-theme='glassdark'] {
  --gl-card:      rgba(255,255,255,.07);
  --gl-soft:      rgba(255,255,255,.06);
  --gl-ink:       #EDEAF7;
  --gl-sub:       #B7B0D0;
  --gl-mut:       #A9A2C4;
  --gl-on-canvas: #D8D2EA;
  --gl-line:      rgba(255,255,255,.14);
  --gl-line2:     rgba(255,255,255,.22);
  --gl-acc-soft:  color-mix(in oklab, var(--gl-acc) 20%, transparent);  /* was $acc33 */
  --gl-pill-bg:   var(--gl-acc);
  --gl-pill-fg:   #1D1B16;
  --gl-nav-bg:    rgba(255,255,255,.08);
  --gl-shadow:    0 12px 40px rgba(0,0,0,.42);
  --gl-link:      color-mix(in oklab, var(--gl-acc) 45%, #B79BF5);
  --gl-blur:      18px;

  --gl-red:#F0839B; --gl-amber:#EFC062; --gl-green:#7FD6A3;
  --gl-purple:#B79BF5; --gl-blue:#8AACF3; --gl-cyan:#72D2E2; --gl-orange:#F0A878;
}
```

### 2.3 Reduce transparency

When `solidSurfaces` is on, blur is removed and four surfaces go opaque. Implement as `:root[data-solid='true']`:

```css
:root[data-solid='true'] { --gl-blur: 0px; }

:root[data-solid='true'][data-theme='glass'] {
  --gl-card:   #FCF9FF;
  --gl-nav-bg: #FFFFFF;
  --gl-soft:   #F1ECFA;
  --gl-line:   rgba(60,50,90,.14);
  --gl-canvas: #EFEAF7;   /* flat, replaces the gradient */
}
:root[data-solid='true'][data-theme='glassdark'] {
  --gl-card:   #221E32;
  --gl-nav-bg: #272238;
  --gl-soft:   #2C2740;
  --gl-line:   rgba(255,255,255,.16);
  --gl-canvas: #15121F;
}
```

Apply blur as `backdrop-filter: blur(var(--gl-blur))` (plus `-webkit-`) on every glass surface — at `0px` it is a no-op, so no conditional class is needed.

---

## 3. Canvas gradients

The page background is a multi-stop radial stack. In light it is fixed; in dark it mixes the accent in.

### Glass (light)

```css
--gl-canvas:
  radial-gradient(900px 500px at 15% 0%,   #E3D5F9 0%, transparent 55%),
  radial-gradient(800px 480px at 85% 8%,   #FAD8E2 0%, transparent 55%),
  radial-gradient(1000px 620px at 50% 105%,#D6E4FA 0%, transparent 60%),
  linear-gradient(160deg, #F4EFFB, #FBF0F3 50%, #EFF3FC);
```

### Glass dark

```css
--gl-canvas:
  radial-gradient(900px 520px at 12% -5%,  color-mix(in oklab, var(--gl-acc) 42%, #3B2E6E) 0%, transparent 58%),
  radial-gradient(820px 480px at 88% 6%,   color-mix(in oklab, var(--gl-acc) 22%, #5A2C56) 0%, transparent 55%),
  radial-gradient(1000px 640px at 52% 106%,color-mix(in oklab, var(--gl-acc) 18%, #1F3A63) 0%, transparent 60%),
  linear-gradient(160deg, #14121F, #191527 50%, #121724);
```

`color-mix()` referencing `var(--gl-acc)` resolves live, so setting `--gl-acc` on `<html>` from JS is enough — no gradient rebuild in JS.

---

## 4. Ambience

An optional tint veil layered **over** the canvas. Low opacity, no motion. Two modes.

Implemented as a double-stop gradient prepended to the canvas stack:

```css
:root[data-ambience]:not([data-ambience='off']) {
  --gl-veil: color-mix(in oklab, var(--gl-amb-tint) var(--gl-amb-pct), transparent);
  background: linear-gradient(var(--gl-veil), var(--gl-veil)), var(--gl-canvas);
}
```

JS sets `--gl-amb-tint` and `--gl-amb-pct`.

### Mode `time` — by clock hour

| Window | Tint | Opacity | Label |
|---|---|---|---|
| 05:00–08:59 | `#E8A87C` | 14% | Dawn |
| 09:00–11:59 | `#9BC4E8` | 13% | Morning |
| 12:00–16:59 | `#8FB8D4` | 13% | Afternoon |
| 17:00–19:59 | `#D98E70` | 16% | Golden hour |
| 20:00–04:59 | `#5A6BA8` | 18% | Night |

### Mode `work` — by load

`ratio` = overdue-or-at-risk tasks ÷ total tasks in the current scope.

| Condition | Tint | Opacity | Label |
|---|---|---|---|
| day closed out | `#7FD6A3` | 14% | Day closed |
| `ratio > 0.35` | `#E8735F` | 18% | Heavy |
| `ratio > 0.18` | `#E6A95C` | 16% | Busy |
| otherwise | `#8AB6E8` | 13% | Calm |

Opacities are capped at 13–18% deliberately — anything higher eats text contrast on the canvas. The control surfaces a live "Now: …" line showing the active label.

---

## 5. Semantic mappings

### Task status

```
open        --gl-blue
inprogress  --gl-amber
review      --gl-purple
done        --gl-green
blocked     --gl-red
```

### Team accents

```
Partners & Leadership   --gl-green
CFO 3 · Simran          --gl-blue
CFO 3 · Khemchand       --gl-purple
CFO 3 · Manish          --gl-cyan
Digital Marketing       --gl-amber
Automation              #D06A9C
```

### Avatars

Disc is the member's team accent at ~17% alpha (`{color}2b`), text is the team accent at full strength, weight 600, `letter-spacing: .02em`. Font size is `round(size * 0.36)`.

---

## 6. Component notes

Only the shell genuinely changes shape. Views mostly keep their logic and swap classes.

### `Topbar.tsx`

Left→right: logo pill · flex spacer · **centered nav pill group** · flex spacer · sync label · bell · avatar.

- Nav is a single rounded container (`--gl-nav-bg`, 1px `--gl-line`, `border-radius: 999px`, `padding: 4px`) holding the tab buttons. Active tab: `--gl-pill-bg` background, `--gl-pill-fg` text, weight 600. Inactive: transparent, `--gl-sub` text, hover to `--gl-soft` + `--gl-ink`.
- Primary tabs, in order: **My Work · Board · Today · This Week · Insights · Alerts**. Everything else goes behind a **More** dropdown: Active Now, Tomorrow, Pending / Overdue, Gone Quiet (14d+), All Tasks, No Due Date. When a More item is active, the More button shows that item's label instead of "More".
- Alerts carries a count badge.
- **Sync label** sits immediately left of the bell: `⟳ Synced Nm ago`, clickable to refresh, `title="Read-only mirror of Zoho Projects — click to refresh"`. Hidden below the mobile breakpoint.
- Every tab and icon button is `min-height: 44px`; icon buttons are 44×44.
- At mid widths the nav wraps to its own full-width row (`order: 10; width: 100%; overflow-x: auto`).

### Profile menu (avatar click)

Order: Theme (Glass / Glass dark segmented) → Ambience (Off / Time of day / Workload, 3-col grid) → "Now: <label>" line → Legibility (Reduce transparency toggle) → account items.

Both segmented groups use the same pill treatment: `flex: 1`, `border-radius: 999px`, 1px border `--gl-pill-bg` when on / `--gl-line2` when off.

### `TeamRail.tsx` ("Nothing on today")

This one has a specific fix baked in. **Do not use `--gl-pill-bg` here** — at a 250×306 slab, full-strength accent reads as a rendering bug. Use:

```css
background: color-mix(in oklab, var(--gl-acc) 16%, <card-base>);
color: var(--gl-ink);
border: 1px solid color-mix(in oklab, var(--gl-acc) 40%, transparent);
border-radius: 24px;
padding: 20px;
box-shadow: var(--gl-shadow);
backdrop-filter: blur(var(--gl-blur));
```

where `<card-base>` is `#FFFFFF` (glass) / `#221E32` (glassdark), or `--gl-card` when solid.

Labels inside use real tokens (`--gl-ink`, `--gl-sub`, `--gl-mut`), **not** `opacity: .5` on `--gl-pill-fg` — those opacities were tuned for white-on-violet and break on a tinted surface.

Idle-member avatar discs are solid `--gl-acc` with `#1D1B16` text, 28×28. The "can't be assessed" disc is `--gl-soft` with a `--gl-line2` border and `--gl-mut` text.

### Mini pills (Today header)

Three, differentiated by treatment so they don't collide:

1. `N due today` — solid `--gl-pill-bg` / `--gl-pill-fg`, weight 600
2. `N in progress` — `--gl-acc-soft` background, 1px `--gl-acc` border, `--gl-ink` text
3. `N done · N overdue` — transparent, 1px `--gl-line2`, `--gl-sub` text

### `SettingsPanel.tsx`

Ambience and Theme have **moved out** of Settings into the profile menu. Settings keeps Legibility only. Don't leave duplicate controls.

### Custom dropdowns

Native `<select>` cannot be themed to match glass. All dropdowns are custom listboxes: `role="listbox"` + `role="option"`, arrow-key navigation, Enter to select, Esc to close with focus returned to the trigger.

---

## 7. Accessibility contract

Non-negotiable; several of these were regressions found and fixed during the prototype.

- **Type floor 12px.** Nothing smaller, including monospace counts and uppercase labels.
- **Hit targets 44px minimum** on every interactive element.
- **Focus rings use fixed high-contrast colors, never `currentColor`** — on a glass surface `currentColor` can land at near-zero contrast against the ring's own backdrop.
- **Reduce transparency** must remove blur *and* make surfaces opaque. Blur alone is not the accessibility win.
- Ambience veils stay in the 13–18% band.
- Rows and action buttons are focusable; the task list supports ↑↓ to move selection and Enter to open, with `1`–`6` switching views globally.
- Overlays (detail panel, palette, menus) trap focus and return it on close.
- Semantic roles throughout: `role="menu"`/`menuitem`, `role="listbox"`/`option`, `role="group"` with `aria-label` on the segmented controls, `aria-checked` on toggles.
- Command palette hint line is literal: `↑↓ navigate · Enter open · Esc close · 1–6 switch views anywhere`

---

## 8. Typography

```
Display / UI:  Outfit — 300, 400, 500, 600, 700
Numeric:       JetBrains Mono — 400, 600
```

JetBrains Mono is used only for counts, IDs and tabular figures. Load both via `next/font` rather than the Google `<link>` the prototype uses.

---

## 9. Suggested order of work

1. `globals.css` — the `--gl-*` blocks, both themes, solid variants, canvas gradients. Verify nothing in the legacy layer shifts.
2. Theme provider — `theme` / `accent` / `ambience` / `solidSurfaces` on `<html>` as `data-*` + `--gl-acc`. Extend `components/Providers.tsx`. Persistence: `localStorage` is fine for accent and ambience; theme and reduce-transparency are worth a column on the user record so they follow the user across devices.
3. `Topbar.tsx` — centered nav, More dropdown, sync label, profile menu.
4. `TeamRail.tsx`, `SettingsPanel.tsx`.
5. `components/views/*`, `TaskTable`, `MemberTaskBox`, `DetailPanel`, `CommandPalette` — class swaps against the new tokens.
6. Accessibility pass against §7. Contrast-probe the sync label, the date subline, and anything else sitting directly on the canvas — those use `--gl-on-canvas`, which exists precisely because `--gl-sub` failed there.

---

## 10. Open decisions

- **Light theme.** The app has none today and `globals.css` says it never did. Ship both Glass and Glass dark, or dark only?
- **Accent + ambience persistence.** localStorage, or user record?
- **Mutations.** The prototype toasts instead of writing back, since it mirrors Zoho read-only. Confirm which actions become real writes.
