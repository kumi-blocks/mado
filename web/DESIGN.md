# Kumi console: design critique and system

The console (Mado's SPA) is where operators at fintechs, and Kumi's own operators, run a banking platform:
ledgers and money, webhooks, the audit trail, people, apps and profiles, and for Kumi, tenants and plans.
This document is the critique of the console as it was on 2026-12-18 and the system every screen follows
from then on. When a screen and this document disagree, fix the screen or change this document first.

## Part 1: critique

Reviewed in the browser against the local stack, as a Kumi operator and as a customer tenant admin, at
1440×900 and 390×844. Stage: working product, first design pass.

### Overall impression

Everything works, but nothing is designed: it is the shadcn starter on a white page. The person's first
question on any screen, "where am I and what can I do here", is answered by a flat list of eighteen links
where daily work and once-a-year settings sit side by side, and the page itself gives no rhythm to scan.
The biggest opportunity is structure: one shell, one way to show a list, one way to show a record, and
settings out of the way.

### Usability

| Finding                                                                                                                                                                                                                                  | Severity    | Recommendation                                                                                                                                                                                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The menu mixes daily work (Ledgers, Team) with settings (Brand, System, Products, Audit settings, Security) under two "Settings" labels, and "Settings" appears twice with different meanings (Audit > Settings and the Settings group). | 🔴 Critical | Main menu holds daily work only. Real settings live in one Settings dialog with sections, opened from a gear in the top bar and from the person's menu, and deep-linkable with `?settings=<section>`.                |
| On a phone the sidebar takes the whole width and the page is unusable.                                                                                                                                                                   | 🔴 Critical | shadcn `Sidebar`: off-canvas sheet below `md`, collapsible to icons on desktop with ⌘B.                                                                                                                              |
| Lists have no sorting, no search, no filter (except the audit trail) and "Load more" floats under the table with no count. Long lists of scopes are plain text dumps.                                                                    | 🔴 Critical | One `DataTable`: sortable headers, a search box, filters where the data has a small set of values, pages of 25 with a "Showing 1–25 of 50 loaded" footer that fetches the next cursor page when you go past the end. |
| Errors of a dialog's submit go to a toast that disappears while the dialog stays open with no hint of what failed. Confirmations close on failure.                                                                                       | 🟡 Moderate | Errors stay where the action happened: inline alert at the top of the form or inside the confirmation, which stays open. Toasts are for success and for one-click actions that have no surface.                      |
| Empty lists say "Nothing here yet." in a table row; the customer-people page shows a bare sentence; a failed load shows only the alert.                                                                                                  | 🟡 Moderate | `EmptyState` with what this is, why it is empty and the first action; `ErrorState` with the message, trace ID and "Try again".                                                                                       |
| Detail pages (person, app, tenant) put everything in equal cards, with a 50-line scope dump next to a checkbox wall inside a scrolling box.                                                                                              | 🟡 Moderate | Detail pattern: header with identity, status and actions; a summary description list; sections below with a heading and their own actions. Scopes as grouped chips, the editor in a dialog or its own section.       |
| Destructive actions (Disable, Request close, Turn off the second factor) are pink buttons next to neutral ones with the same weight.                                                                                                     | 🟡 Moderate | Primary action is the only filled button. Destructive actions are outline buttons with a destructive label colour; the confirmation carries the red button and says what happens.                                    |
| Dates are long and noisy (12/18/2026, 10:31:30 AM) everywhere, in the tenant's zone with no zone shown.                                                                                                                                  | 🟢 Minor    | `formatDate` short form in tables (Dec 18, 10:31), full date and zone in a tooltip and in detail views.                                                                                                              |
| No dark mode, no keyboard shortcut to jump between pages.                                                                                                                                                                                | 🟢 Minor    | Theme (system, light, dark) in Settings > System and the person's menu. ⌘K opens "Go to" with every page and settings section the person may open.                                                                   |

### Visual hierarchy

- **What draws the eye first:** the black "Create" button on list pages, and on detail pages the pink
  destructive buttons. The data, which is the point, has the least weight.
- **Reading flow:** title, subtitle, then an unstyled table with 16px rows and no column alignment rules:
  amounts and dates align left, statuses float.
- **Emphasis:** uppercase tracked group labels (LEDGER, EVENTS) shout more than the links under them.

### Consistency

| Element        | Issue                                                                                                             | Recommendation                                                                                                                     |
| -------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Dialogs        | `FormDialog` in some pages, hand-built `Dialog` with its own footer in others (Team), cards with forms in others. | Every create and edit form in a dialog is a `FormDialog`; long editors (profile, subscription) are pages with a sticky action bar. |
| Buttons        | Primary in the header on some pages, inside cards on others; `size="sm"` mixed with default in the same row.      | One header action slot; default size in headers and forms, `sm` only inside tables and section headers.                            |
| Empty rows     | Three spellings of the empty row.                                                                                 | `DataTable` owns it.                                                                                                               |
| Settings forms | Brand, System and Audit settings are a card each with a Save inside; Security is tabs of cards.                   | One settings section layout: heading and description, then groups separated by rules, Save at the end of each group.               |
| Typography     | Geist at four sizes with no scale; mono only sometimes for IDs.                                                   | The scale below; mono only for machine values (IDs, scopes, CIDRs, keys, hashes).                                                  |

### Accessibility

- **Colour contrast:** body text passes; muted text (#737373 on #fafafa) is 4.4:1 and fails AA at 12px.
  Pink destructive buttons (red on light red) fail at 3.6:1.
- **Touch targets:** sidebar links are 32px high, table actions 28px; fine for pointer, small for touch.
- **Keyboard:** no skip link; focus rings are faint (`ring/50`); the menu has no landmark name; the
  Settings group heading is not a heading.
- **Labels:** icon-only copy buttons are labelled; the scope checkboxes are labelled by the scope name,
  which reads as code to a screen reader.

### What works well

- The permission model is visible: pages and buttons show only what the session may call.
- Step-up is honest: forms say before sending that a second factor is needed and keep the draft.
- The IP allowlist protects the editor's own address.
- i18n from day one: every string is already in `locales/en`.

### Priority recommendations

1. **Shell and navigation**: daily work in the sidebar, settings in a deep-linkable dialog, a top bar with
   the page's place, ⌘K and the person's menu. Responsive.
2. **One list pattern and one record pattern**: `DataTable`, `PageHeader`, `DetailList`, `Section`,
   `EmptyState`, `ErrorState`, `StatusBadge`, used by every page.
3. **Errors where they happen and calmer actions**: inline problems in forms and confirmations, one
   primary action per surface, destructive actions confirmed with consequences.

## Part 2: direction

**Subject:** a back office for money. The people using it reconcile, investigate and change access.
They read far more than they write, and every write can matter.

**Direction: "ledger paper and indigo ink".** Calm cool paper, ink-blue text, one indigo (Japanese
_ai_, the dye of work clothes) for the things you act on, and the data set in IBM Plex, a typeface
built for an institution's documents, with tabular figures. Dense but never cramped: 36px table rows,
14px text, generous gutters between sections, no decoration that does not encode something.

The one memorable element is the **identity seal** at the top of the sidebar: a square monogram in indigo
for the organization (or its logo), and for Kumi operators a filled ink seal with "Operations". You
always know whose console you are in before you act. Everything else stays quiet.

What we deliberately avoid: cream backgrounds, terracotta or acid accents, all-caps tracked labels,
cards for everything, gradients, the same shadow under every box, motion on load, `→` in labels.

## Part 3: system

### Colour tokens

Defined in `src/index.css` as CSS variables, light and dark, consumed through Tailwind (`bg-background`,
`text-muted-foreground`, ...). Never write a hex in a component.

| Token                | Light               | Dark      | Use                                             |
| -------------------- | ------------------- | --------- | ----------------------------------------------- |
| `--background`       | `#f6f7f9` paper     | `#0e1420` | App canvas behind content                       |
| `--card`             | `#ffffff`           | `#141b29` | Tables, sections, dialogs                       |
| `--foreground`       | `#172033` ink       | `#e6eaf2` | Text                                            |
| `--muted-foreground` | `#556070`           | `#97a1b3` | Secondary text (≥ 4.5:1 on card and background) |
| `--primary`          | `#1f4f82` ai indigo | `#7fb0e6` | Primary buttons, links, focus, active nav       |
| `--border`           | `#dde2ea`           | `#253044` | Rules and table lines                           |
| `--destructive`      | `#b42331`           | `#f07a83` | Destructive text, danger badges                 |
| `--success`          | `#17714f`           | `#5cc79c` | Success badges, credits                         |
| `--warning`          | `#8a5300`           | `#e5b35c` | Warning badges                                  |
| `--sidebar`          | `#eef1f5`           | `#0b111b` | Sidebar                                         |

Status colours always come with a word (and a dot), never colour alone.

### Typography

- **IBM Plex Sans** (variable) for everything; **IBM Plex Mono** only for machine values: IDs, scopes,
  CIDRs, client IDs, secrets, hashes, event types.
- Scale (px / line height / weight): page title 20/28/600; section title 15/22/600; body 14/20/400;
  table and form label 13/18/500; meta and help 12/16/400. No all-caps labels.
- Numbers in tables use `tabular-nums` and align right; money shows the asset code after the amount.

### Spacing and density

- 4px grid. Page padding 24px (16px on phones), 24px between sections, 16px inside a section, 8px
  between a label and its control.
- Table rows 36px (`h-9`), header 32px; dialog width 32rem for short forms, 48rem for wide ones.
- Radius: 6px controls, 8px sections and dialogs; nothing rounder.
- One elevation: dialogs, menus and popovers. Sections are bordered, not shadowed.

### Components and rules

| Component       | Rule                                                                                                                                                                                                                                                                                                     |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PageHeader`    | Title, one-line description, optional back link above the title and badges beside it. Actions on the right: at most one primary, the rest outline.                                                                                                                                                       |
| `DataTable`     | Every list. Columns declare `sortable`, `align: "right"` for numbers and dates, and `meta` for mono. Toolbar: search, then filters, then the table's own actions. Pagination footer with the loaded count; "Next" past the loaded rows fetches the next cursor page. The first cell links to the record. |
| `EmptyState`    | Inside the table body or a section: icon, "No ledgers yet", one sentence on what they are for, and the create action when allowed. Search with no match says "No results for …" with "Clear search".                                                                                                     |
| `ErrorState`    | A load that failed: the problem's message, the trace ID with copy, and "Try again".                                                                                                                                                                                                                      |
| Loading         | Skeleton rows in the table's shape; skeleton lines in a section. Never a spinner on a whole page.                                                                                                                                                                                                        |
| `Section`       | A titled block of a detail page or a settings section, with optional description and actions. Bordered card only when it holds a table or a form.                                                                                                                                                        |
| `DetailList`    | The summary of a record: label column 160px, values in body text, mono for IDs with copy.                                                                                                                                                                                                                |
| `StatusBadge`   | `success`, `warning`, `danger`, `neutral`, `info`, each with a dot and a word.                                                                                                                                                                                                                           |
| `FormDialog`    | Create and short edit forms. Fields stacked, labels above, help under the field, errors under the field and the request's problem as an alert at the top of the form. Footer: Cancel (outline), then the action named for what it does ("Create ledger").                                                |
| `ConfirmAction` | Any action that cannot be undone or that changes access or money. Title is the question ("Disable bruno?"), the description says what happens, buttons are "Cancel" and the action's own name. The problem shows inside and the dialog stays open.                                                       |
| Toast           | Success of an action ("Ledger created") and errors of one-click actions without a form (a switch, a copy).                                                                                                                                                                                               |
| `StepUpNotice`  | Above the Save of any action whose operation asks for the second factor.                                                                                                                                                                                                                                 |

### Page patterns

- **List:** `PageHeader` (title, description, primary action) → `DataTable`.
- **Detail:** back link → `PageHeader` (name, status badge, actions) → `DetailList` summary → sections
  (tables, related records). Destructive actions go in the header's "More" menu or at the end, never first.
- **Form:** dialogs for up to about six fields; longer editors are pages with sections and an action bar
  at the bottom (Cancel, primary).
- **Empty:** `EmptyState` where the content would be.
- **Loading:** skeleton in the content's shape.
- **Error:** `ErrorState` where the content would be; problems of an action next to the action.

### Shell and navigation

- **Sidebar** (`SidebarProvider`): identity seal and organization name; groups in sentence case:
  Overview; Ledger (Ledgers, Assets); Events and webhooks (Webhooks, Event stream); Audit (Audit trail);
  Access (Team, Profiles, Apps); for Kumi operators, Operations (Tenants, Plans, Customer people). The
  footer is the person's menu: name, session's second factor state, Settings, theme, Sign out.
- **Top bar:** sidebar toggle, the page's section, "Go to…" (⌘K), and Settings.
- **Settings dialog:** opened from the top bar, the person's menu and ⌘K; the URL carries
  `?settings=<section>` so a link, a reload and the step-up sign-in come back to it. Sections, shown
  only with their read operation: Account, System (language, theme, time zone), Brand, Security (second
  factor, IP allowlist, password, single sign-on), Products and contract, Audit retention.
- **Responsive:** below `md` the sidebar is a sheet; tables scroll horizontally inside their frame;
  the settings dialog takes the whole screen with its sections as a select.

### Copy

- Sentence case everywhere. Buttons start with a verb and name the thing: "Create ledger", "Add person",
  "Turn off the second factor". The toast repeats it: "Ledger created".
- Errors say what happened and what to do; they never apologize.
- Empty states: what this is, why it is empty, how to start.
- Use the product's nouns: a customer sees its "organization", Kumi operators manage "tenants"; person
  (not user), profile, app, webhook (not subscription) in headings; keep the API's word in mono where
  people need it.

### Accessibility

- AA contrast for every token pair above, focus ring 2px `--ring` with offset, a "Skip to content" link,
  the sidebar `nav` named "Main", headings in order (one `h1` per page, `h2` per section).
- Every icon-only button has an `aria-label` and a tooltip; status is never colour alone.
- Dialogs trap focus and return it; ⌘K and Escape work everywhere.
- Motion only on what the person did (dialogs, menus); `prefers-reduced-motion` turns it off.
