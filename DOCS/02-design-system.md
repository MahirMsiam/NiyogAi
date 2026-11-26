# 02 — Design System: Niyog AI

| | |
|---|---|
| Status | Draft for review |
| Date | 2026-11-27 |
| Inputs | 01 PRD (personas, journeys, NFRs) |
| Implementation | Tailwind CSS v4 tokens as CSS variables + shadcn/ui (Radix) components, in `src/ui/` (ADR-002) |

## 1. Design principles

1. **Calm and respectful.** People are anxious when hiring is about their livelihood. Use plain words, no hype, and never shame. A declined candidate reads "Not moving forward this time", followed by their feedback, never a red "REJECTED".
2. **Phone first, weak network first.** Design at 360 px wide on a low-end Android over a slow connection first, then scale up for HR on laptops.
3. **Bangla is a first-class language.** Every screen is designed and tested in Bangla, which runs longer and taller than English. Layouts must not break when text grows by 30%.
4. **Show the process.** The candidate always sees where they are, what comes next and the deadline. Staff always see why the AI scored what it did.
5. **Blind by default for staff.** Review screens show no identity fields until the viva stage, and the UI never hints at them.
6. **Meaning never depends on colour alone.** Every status has text and an icon as well.
7. **One look.** Only tokens and components from this document. No one-off colours, sizes or components.

Style: **flat, content-first.** No gradients or decorative shadows. Hover and press states change colour or opacity. Icons are Lucide SVG, never emoji.

## 2. Tokens

Tokens are CSS custom properties in `src/ui/tokens.css`, mapped into Tailwind's theme. Components use semantic tokens only, never raw hex.

### 2.1 Colour

| Token | Light value | Use | Contrast on its background |
|---|---|---|---|
| `--color-primary` | `#0369A1` | Primary buttons, links, focus ring | white text 5.9:1 |
| `--color-on-primary` | `#FFFFFF` | Text on primary | — |
| `--color-primary-soft` | `#E0F2FE` | Selected rows, info backgrounds | — |
| `--color-background` | `#F8FAFC` | App background | — |
| `--color-surface` | `#FFFFFF` | Cards, dialogs, inputs | — |
| `--color-foreground` | `#0F172A` | Body text | 17:1 on surface |
| `--color-muted-foreground` | `#475569` | Secondary text, helper text | 7.6:1 on surface |
| `--color-border` | `#CBD5E1` | Dividers, input borders (inputs use `--color-border-strong`) | — |
| `--color-border-strong` | `#64748B` | Input borders (needs 3:1 for non-text UI) | 4.8:1 on surface |
| `--color-success` | `#15803D` | Advance, completed | white text 5.0:1 |
| `--color-success-soft` | `#DCFCE7` | Success backgrounds | — |
| `--color-warning` | `#B45309` | Borderline, needs attention, deadlines | white text 5.0:1 |
| `--color-warning-soft` | `#FEF3C7` | Warning backgrounds | — |
| `--color-danger` | `#B91C1C` | Destructive actions, errors, fairness alerts | white text 6.5:1 |
| `--color-danger-soft` | `#FEE2E2` | Error backgrounds | — |
| `--color-neutral-status` | `#475569` | "Not moving forward", withdrawn, expired | white text 7.6:1 |

The contrast figures must be re-checked by the automated axe run (06 Test Strategy), not trusted from this table.

**Status mapping** (always text + icon + colour):

| Status | Colour token | Icon | Candidate wording (en / bn) |
|---|---|---|---|
| Advance | success | `CircleCheck` | "Moving forward" / "পরবর্তী ধাপে যাচ্ছেন" |
| Borderline (staff only) | warning | `CircleHelp` | — candidate sees "Under review" / "পর্যালোচনা চলছে" |
| Decline | neutral-status | `CircleMinus` | "Not moving forward this time" / "এবার পরবর্তী ধাপে যাচ্ছেন না" |
| In progress | primary | `Clock` | "In progress" / "চলছে" |
| Needs your action | warning | `CircleAlert` | "Action needed" / "আপনার করণীয় আছে" |

Dark mode: **P1**. The tokens are structured so a `[data-theme=dark]` block can be added without touching components.

### 2.2 Typography

**Font: Noto Sans Bengali** (variable, weights 400–700, Bengali + Latin subsets), self-hosted through `next/font` so that no request goes to a third-party font CDN and the font cache works offline. Fallback stack: `"Noto Sans Bengali", "Noto Sans", system-ui, sans-serif`. A single family for both scripts keeps the weight and rhythm the same when Bangla and English sit on one line.

| Token | Size / line height | Weight | Use |
|---|---|---|---|
| `text-display` | 28 / 36 px (mobile), 36 / 44 px (≥ 1024) | 700 | Page hero on the career page |
| `text-h1` | 24 / 32 | 700 | Page title |
| `text-h2` | 20 / 28 | 600 | Section title |
| `text-h3` | 18 / 26 | 600 | Card title |
| `text-body` | 16 / 26 | 400 | Default body. **Never smaller than 16 px for candidate-facing body text** |
| `text-body-sm` | 14 / 22 | 400 | Staff tables, helper text |
| `text-caption` | 13 / 20 | 500 | Labels on badges and charts (minimum) |

Bangla needs a taller line height (×1.6 for body text) for its matras and conjuncts, and the values above already include it. Numbers and dates are formatted with `Intl` for the active locale: `bn-BD` gives Bangla digits and dates, `en-GB` gives English (for example 27 Nov 2026).

### 2.3 Spacing, size, radius, elevation, motion

- **Spacing scale (4 px base):** `1`=4, `2`=8, `3`=12, `4`=16, `5`=20, `6`=24, `8`=32, `10`=40, `12`=48, `16`=64.
- **Touch targets:** at least 44 × 44 px, with 8 px between targets.
- **Radius:** `--radius-sm` 6 px (inputs, badges), `--radius-md` 10 px (buttons, cards), `--radius-lg` 16 px (dialogs, sheets).
- **Elevation:** flat. Cards use a 1 px `--color-border`. The only shadow is `--shadow-overlay` for dialogs, popovers and the chat panel.
- **Motion:** 150 ms ease-out for hover and press, 200 ms for sheet and dialog entry, 120 ms for exit. All non-essential motion is removed under `prefers-reduced-motion`. Width and height are never animated.

### 2.4 Breakpoints and grid

| Name | Min width | Layout |
|---|---|---|
| base | 0 (design at 360) | Single column, 16 px page padding, bottom-anchored primary action on long forms |
| `sm` | 640 | Single column, 24 px padding |
| `md` | 768 | Two columns where useful (job list + filters) |
| `lg` | 1024 | Staff app: 240 px sidebar + content; 12-column grid, 24 px gutters |
| `xl` | 1280 | Max content width 1200 px, centred |

No horizontal scrolling at any width, except inside data tables, which scroll inside their own container with a sticky first column.

## 3. Components

All components live in `src/ui/`. They're built on shadcn/ui (Radix primitives) and styled only with tokens. Names are PascalCase; one component per file; variants use `class-variance-authority`.

| Component | Variants | States | Notes |
|---|---|---|---|
| `Button` | primary, secondary, ghost, destructive; sizes md (44 px), sm (36 px, staff desktop only) | default, hover, active, focus-visible, disabled, loading | Loading shows a spinner and keeps the label; disabled always explains why with nearby text |
| `Input`, `Textarea`, `Select`, `Checkbox`, `RadioGroup`, `DatePicker` | — | default, focus, invalid, disabled, read-only | Visible label always (never placeholder-only); helper text below; error text below the field with `aria-describedby` |
| `FileUpload` | CV, document | empty, dragging, uploading (progress), done, invalid type/size, failed (retry) | Validates type and size before upload; shows file name and size |
| `FormErrorSummary` | — | — | At top of long forms after a failed submit; links to each field |
| `Card` | default, interactive | default, hover (interactive), selected | |
| `Badge` / `StatusBadge` | the status mapping in §2.1 | — | Text + icon + colour |
| `Stepper` | horizontal (≥ md), vertical (base) | done, current, upcoming, blocked | The candidate's pipeline: Applied → Screening → Assessment (3) → Viva → Offer → Onboarding |
| `Timer` | — | normal, warning (< 5 min), critical (< 1 min), expired | Server time is the authority; `aria-live="polite"` at 5 min and 1 min only |
| `QuestionCard` | mcq, written, voice | unanswered, answered, flagged, locked | Written variant shows a word counter |
| `VoiceRecorder` | — | needs-permission, permission-denied (help text), idle, recording (level meter + elapsed), recorded (play back, re-record, submit), uploading, uploaded, upload-failed (retry keeps the audio) | Large 64 px record button; works with keyboard (Space toggles); always shows the question text |
| `ChatPanel` | floating launcher (candidate and public), docked (employee portal) | closed, open, typing, streaming answer, error (retry), out-of-quota | Every answer shows its source chips; "Ask HR" action (P1); the mode label is always visible ("Candidate help", "Employee assistant") |
| `DataTable` | — | loading (skeleton rows), empty, error, populated; sortable headers; pagination | Staff only; sticky first column on scroll |
| `ReviewPanel` | blind (default), identified (viva stage onward) | — | Blind variant replaces identity with a candidate code, e.g. `C-7F3A` |
| `ScoreBreakdown` | — | — | Per-criterion bars with numbers and an evidence quote under each; never colour-only |
| `FairnessChart` | — | normal, warning (< 0.8 ratio), too-few-to-compare | Bar chart with a 0.8 reference line and data labels; a table view is available |
| `Dialog`, `Sheet` | — | open, closing | Focus is trapped and returned; Escape closes; destructive dialogs name the thing being destroyed |
| `Toast` | info, success, error | — | `aria-live`; error toasts stay until dismissed |
| `EmptyState` | — | — | Icon + one sentence + a primary action where one exists |
| `Skeleton` | text, card, table-row | — | Reserves final layout size (CLS < 0.1) |
| `LanguageToggle` | — | — | "বাংলা / English"; persists to profile and cookie |
| `AuditChainStatus` | — | verified, broken (with first bad entry), checking | Admin only |

## 4. Patterns

- **Page states:** every data-driven view defines loading (skeleton), empty (`EmptyState`), error (message + retry), and success. There are no blank screens.
- **Forms:** validate inline on blur, again on submit; show `FormErrorSummary` after a failed submit; keep user input on error; the primary action sits at the end of the form and, on phones, is sticky at the bottom.
- **Long processes:** any wait over 1 s shows progress; AI results that can take minutes show "We'll email you" instead of a spinner.
- **Destructive or irreversible actions** (decline, approve an offer, publish a job): confirm in a `Dialog` that restates the consequence; the reason field is required where the PRD says so.
- **Assessment mode:** a full-screen, distraction-free layout with no chat launcher, no navigation away and a visible timer. Leaving shows a warning that the timer keeps running. The assistant is still reachable through a small "Help" link that opens a limited help sheet with no question content.
- **Explaining AI:** every AI score has a "Why this score?" disclosure listing the criteria and evidence. Candidate-facing explanations come only from the feedback report.
- **Blind review:** staff review screens show a candidate code instead of a name. A banner says "Blind review: identity is hidden until the viva stage".
- **Navigation:** candidates get a top bar with Jobs / My applications / Help, plus a language toggle. Staff get a sidebar with Jobs, Candidates queue, Viva, Offers, Knowledge base, Dashboard, Audit and Settings. Every view has a deep-linkable URL; browser back always works.

## 5. Accessibility standard

Target **WCAG 2.2 AA**:
- Contrast of at least 4.5:1 for text and 3:1 for UI components and focus indicators.
- A visible focus ring (2 px `--color-primary`, 2 px offset) on every interactive element.
- Full keyboard operation, including the voice recorder and the assessment.
- Landmarks and headings in order. Form fields have labels and described errors. Icon-only buttons have `aria-label`.
- `lang` attributes switch with the locale (`bn`, `en`), and mixed-language content is wrapped with its own `lang`.
- Timers: candidates with an approved accommodation get extra time (configurable per accommodation).
- The voice stage has a written alternative (PRD ASM-06).
- Captions: interview questions are always shown as text, and audio is never the only channel.
- Automated checks run axe on every E2E page. A manual screen-reader pass (TalkBack on Android, NVDA on Windows) covers the candidate journey before release.

## 6. Content and voice

- Plain, short sentences. Use the respectful **আপনি** form in Bangla. No legal jargon in candidate-facing text.
- Say what happens next and when: "You'll get your result by email within 24 hours."
- Tell candidates where AI is used, every time: "This round is scored by AI using the job's published criteria. You can ask for a human review."
- Error messages say what went wrong and what to do: "The file is larger than 5 MB. Please upload a smaller PDF or Word file."
- All strings are stored in message catalogues (`messages/bn.json`, `messages/en.json`). There's no hard-coded UI text, and CI fails on a missing key.

## 7. Performance budget (UI)

- Candidate pages: ≤ 170 KB gzipped JS on first load. Fonts are subset and preloaded. Images are AVIF/WebP and lazy-loaded below the fold.
- LCP ≤ 2.5 s and CLS < 0.1 on Lighthouse mobile (simulated slow 4G). Checked in CI (06 Test Strategy).
- Server components by default. Client components only where there's interaction (recorder, timer, chat, forms).

## 8. Developer experience (staff/operator side)

The staff app uses the same system with the denser `sm` button and `text-body-sm` for tables on screens ≥ 1024 px. There's no separate admin theme.
