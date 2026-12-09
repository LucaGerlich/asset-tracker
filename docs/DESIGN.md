# Asset Tracker Design Language

This is the design language for the Asset Tracker app. Use it for every new screen and every UI change. The tokens live in `src/app/globals.css`, the primitives in `src/components/ui`, and `bun run lint:design` (run in CI) rejects the patterns listed in §9. The marketing site is a separate project and not covered here.

**In short:** grayscale UI. Near-black for primary actions. One blue for links, focus and the current selection. Signal colours only as small dots and in data (charts). Geist at weights 400, 500 and 600. Borders drawn as 1px shadow rings. Tight letter-spacing on headings. A 4px spacing grid. 6px corners on controls, 12px on cards and overlays.

---

## 1. Atmosphere

The app is a tool people use every day to look things up and change records. It should feel precise, calm and dense, like a well-made instrument: no gradients, no glow, no decorative colour. Hierarchy comes from size, weight, spacing and three or four steps of gray, not from colour. When colour shows up, it means something: a link, a focused control, the status of an asset, a data series.

Rules of thumb:

- **Colour carries meaning, never decoration.** If removing a colour loses no information, remove it.
- **Spacing separates, lines don't.** Use whitespace and a change of surface between sections. Use hairlines only inside a component, like table rows or menu groups.
- **Weight over size.** Use 500 or 600 to make one thing stand out, before reaching for a bigger size.
- **Quiet interactions.** Hover changes background and text colour. Nothing moves, grows or glows.

---

## 2. Colour

### 2.1 Surfaces and text (light / dark)

| Token                     | Light                     | Dark                      | Role                                                                                                                |
| ------------------------- | ------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `--background`            | `#fafafa` (canvas gray)   | `#0a0a0a`                 | Page canvas                                                                                                         |
| `--card` / `--popover`    | `#ffffff` (paper white)   | `#111111`                 | Cards, dialogs, menus, popovers                                                                                     |
| `--muted` / `--secondary` | `#f2f2f2` (recessed gray) | `#1a1a1a`                 | Recessed surfaces: switch tracks, code, neutral pills, table header                                                 |
| `--accent`                | `#ebebeb` (hover gray)    | `#1f1f1f`                 | Hover and pressed background for ghost and outline controls                                                         |
| `--foreground`            | `#171717` (ink)           | `#ededed`                 | Headings, body text, primary icons                                                                                  |
| `--muted-foreground`      | `#666666` (graphite)      | `#a1a1a1`                 | Secondary text, labels, captions, inactive nav. Meets 4.5:1 on canvas and card                                      |
| `--subtle-foreground`     | `#8f8f8f` (ash)           | `#707070`                 | Disabled text, decorative glyphs, empty-state icons. **Not for readable text** (below 4.5:1), placeholders included |
| `--border`                | `rgb(0 0 0 / 0.08)`       | `rgb(255 255 255 / 0.10)` | Colour of every hairline and shadow ring. It's translucent, so it suits any surface                                 |
| `--border-strong`         | `rgb(0 0 0 / 0.15)`       | `rgb(255 255 255 / 0.18)` | Hovered input ring, dividers that need more weight                                                                  |
| `--primary`               | `#171717`                 | `#ededed`                 | Primary button fill, checked checkbox and switch                                                                    |
| `--primary-foreground`    | `#ffffff`                 | `#0a0a0a`                 | Text and icons on primary                                                                                           |

### 2.2 The accent: one blue

| Token         | Light     | Dark      | Role                                                                                                                                               |
| ------------- | --------- | --------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--link`      | `#0068d6` | `#3b8eff` | Inline links, "view all" text links                                                                                                                |
| `--ring`      | `#0068d6` | `#3b8eff` | Keyboard focus outline (see 4.1)                                                                                                                   |
| `--selection` | `#0068d6` | `#3b8eff` | The _current_ item marker: active tab underline, the active step in a progress indicator. Never as a stripe on the side of a card, row or nav item |

Blue is never a button fill, a card background, an icon colour for decoration, or a heading colour. Primary buttons are near-black (ink), not blue.

### 2.3 Signal colours (dots and data only)

Signal colours mark the state of a record. They appear as an **8px dot** (`size-2 rounded-full`) next to neutral text, in charts, and in exactly three larger places: the destructive button, inline form error text, and the icon of an alert. Never as a pill fill, a row background or a large block of coloured text.

| Token             | Light     | Dark      | Meaning in this app                                |
| ----------------- | --------- | --------- | -------------------------------------------------- |
| `--signal-green`  | `#398e4a` | `#45a557` | Available, deployable, active, success             |
| `--signal-blue`   | `#0062d1` | `#52aeff` | Assigned / deployed, in use, info                  |
| `--signal-amber`  | `#c27803` | `#ff990a` | Pending, expiring soon, maintenance, warning       |
| `--signal-red`    | `#d93036` | `#e5484d` | Broken, lost, overdue, expired, error, destructive |
| `--signal-purple` | `#7820bc` | `#bf89ec` | Archived, retired, reserved                        |
| `--signal-teal`   | `#067a6e` | `#45dec5` | Requests, in transit                               |
| `--signal-gray`   | `#8f8f8f` | `#707070` | Unknown, draft, not set                            |

In code, a status is a neutral pill with one of the `dot-green`, `dot-blue`, `dot-amber`, `dot-red`, `dot-purple`, `dot-teal` or `dot-gray` utilities (from `globals.css`), which add the leading dot. Colour maps return `"bg-secondary text-secondary-foreground dot-green"`, never palette fills. Badge's `success`/`warning`/`info`/`destructive` variants use the same utilities, and `StatusBadge` maps status names to them. A standalone dot (a legend, a table cell without a label) is `size-2 rounded-full bg-signal-green`.

User-defined status colours (status types in settings) are drawn as the dot colour only. The label next to them stays in `--foreground`.

**Charts** use the signal colours as their categorical palette, in this order: blue, green, amber, purple, teal, red, gray. `--chart-1` to `--chart-5` map to the first five. A chart is data, so full-colour bars and lines are allowed there and nowhere else.

---

## 3. Typography

**Families:** Geist Sans for all UI text, Geist Mono for codes, serial numbers, asset tags, IDs, keyboard shortcuts and numbers in tables that need to align (`tabular-nums`). Both come from the `geist` package (`GeistSans.variable`, `GeistMono.variable` in the root layout) and are exposed as Tailwind's `font-sans` and `font-mono`.

**Three weights:** `font-normal` (400) for body text, labels, buttons, inputs and table cells. `font-medium` (500) for emphasis inside UI: card titles, table headers, nav items, selected values. `font-semibold` (600) for headings and key numbers only. **No `font-bold` (700) or heavier, anywhere.**

**Scale.** Tracking is in `em`, so it scales with size:

| Role                             | Tailwind                 | Size / line | Weight | Tracking             |
| -------------------------------- | ------------------------ | ----------- | ------ | -------------------- |
| Page title (app)                 | `text-2xl`               | 24 / 32     | 600    | `tracking-[-0.03em]` |
| Section heading                  | `text-lg`                | 18 / 28     | 600    | `tracking-[-0.02em]` |
| Card title                       | `text-base`              | 16 / 24     | 600    | `tracking-[-0.01em]` |
| Dialog / sheet title             | `text-heading`           | 18 / 28     | 600    | `tracking-[-0.02em]` |
| Body                             | `text-sm`                | 14 / 20     | 400    | normal               |
| Long-form body (docs, help)      | `text-base`              | 16 / 24     | 400    | normal               |
| Caption, helper text, table meta | `text-xs`                | 12 / 16     | 400    | normal               |
| Stat value                       | `text-stat tabular-nums` | 24 / 32     | 600    | `tracking-[-0.03em]` |
| Code, tag, serial                | `font-mono text-[13px]`  | 13 / 20     | 500    | normal               |

`globals.css` defines named utilities for the tracked roles (`text-title`, `text-heading`, `text-stat`) so pages don't repeat arbitrary values. Below 16px, tracking stays normal. App UI text is 14px by default. 16px is for reading, not for controls.

---

## 4. Shape, depth and focus

### 4.1 Focus: a double ring made from an outline

Every focusable element shows keyboard focus as **a 2px blue outline offset by 2px**:

```
focus-ring          /* buttons, checkboxes, switches, links, custom controls */
focus-ring-inset    /* text fields: outline on the edge, shadow ring hidden */
```

Both are `@utility` classes in `globals.css`; never rebuild the outline by hand.

The 2px offset lets the surface behind show through as an inner ring, so it looks like the classic two rings (surface gap plus blue ring). It does that without using `box-shadow`, so it never clashes with shadow borders, and it stays visible in Windows forced-colours mode, where shadows are removed. Never write `outline-none` without this replacement. Never build focus with `ring-*` utilities.

### 4.2 Borders are shadow rings

Containers get their edge from a 1px shadow ring, not a CSS `border`. A ring doesn't affect layout, stacks with elevation in one `box-shadow`, and lines up exactly with the corner radius.

| Token (Tailwind utility) | Value (composed with `--border`)                                                                            | Use                                                                   |
| ------------------------ | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `shadow-border`          | `0 0 0 1px var(--border)`                                                                                   | Default edge: inputs, outline buttons, cards in a grid, table wrapper |
| `shadow-raised`          | ring + `0 2px 2px rgb(0 0 0 / 0.04)`                                                                        | Cards that sit on the canvas (dashboard widgets, detail-page panels)  |
| `shadow-popover`         | ring + `0 1px 1px rgb(0 0 0 / 0.02), 0 4px 8px -4px rgb(0 0 0 / 0.04), 0 16px 24px -8px rgb(0 0 0 / 0.06)`  | Dropdown menus, popovers, selects, command palette, tooltips          |
| `shadow-modal`           | ring + `0 1px 1px rgb(0 0 0 / 0.02), 0 8px 16px -4px rgb(0 0 0 / 0.04), 0 24px 32px -8px rgb(0 0 0 / 0.06)` | Dialogs, sheets                                                       |

In dark mode the depth layers are invisible, so elevation reads from the surface colour (`--card` is lighter than `--background`) and the ring.

CSS `border` is still right for **hairlines inside a component**: table rows (`border-b`), menu separators, the header's bottom edge, tab list baselines. Always use the `border-border` colour, never a palette gray. Don't use Tailwind's `shadow-lg`, `shadow-xl` or `shadow-2xl` or arbitrary shadows.

### 4.3 Corner radius

| Tailwind       | Value         | Use                                                                                           |
| -------------- | ------------- | --------------------------------------------------------------------------------------------- |
| `rounded-sm`   | 4px           | Checkbox, small inline elements (kbd, code)                                                   |
| `rounded-md`   | 6px           | **Default.** Buttons, inputs, selects, menu items, tabs, tooltips                             |
| `rounded-lg`   | 8px           | Image thumbnails, photo galleries                                                             |
| `rounded-xl`   | 12px          | Cards, dialogs, popovers, dropdown menus, sheets (top corners only when docked to the bottom) |
| `rounded-full` | pill / circle | Avatars, status dots, count badges, switch. Nothing else                                      |

Nothing on functional UI goes above 12px (`rounded-2xl` and up are out).

---

## 5. Spacing and layout

Tailwind's spacing unit is already 4px. Use only these steps: `0.5` (2px, icon nudges), `1`, `1.5` (6px, inside compact controls), `2`, `3`, `4`, `6`, `8`, `10`, `12`, `16`, `24`. No arbitrary spacing values (`p-[13px]`).

| Thing                                       | Value                                                                                                                                                                                                                                         |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Control heights                             | `h-8` small (32), `h-10` default (40), `h-12` large (48). Icon buttons are square at the same heights                                                                                                                                         |
| Control padding                             | `px-3` inputs, `px-4` buttons (`px-3` small)                                                                                                                                                                                                  |
| Gap between related controls                | `gap-2` (8)                                                                                                                                                                                                                                   |
| Gap inside a group (form fields, card body) | `gap-3` / `gap-4`                                                                                                                                                                                                                             |
| Gap between sections and cards              | `gap-6` (24)                                                                                                                                                                                                                                  |
| Card padding                                | `p-6` (24), `p-4` (16) for compact widgets                                                                                                                                                                                                    |
| Page padding                                | `px-4 md:px-6`, `py-6`                                                                                                                                                                                                                        |
| Content width                               | `max-w-[1200px]` for reading pages and forms, `max-w-[1400px]` for tables and dashboards                                                                                                                                                      |
| App header                                  | `h-16` (64)                                                                                                                                                                                                                                   |
| Page header                                 | `<h1 className="text-title">` plus an optional `text-sm text-muted-foreground` description on the left, actions on the right, `mb-6`. The page sits directly in `<main>` (which already pads `p-4 md:p-8`), with no extra `container` padding |

Use the standard Tailwind breakpoints (`sm` 640, `md` 768, `lg` 1024, `xl` 1280). Tables fall back to the card list (`ResponsiveTable`) below `md`.

---

## 6. Motion

- Hover and press change **colour only** (`transition-colors duration-150`). No `hover:scale`, `active:scale`, `hover:-translate-y` or lift effects on controls or cards.
- Overlays (dialog, popover, menu, select, tooltip) enter with a fade plus a 95% to 100% scale (`animate-in fade-in-0 zoom-in-95` from `tailwindcss-animate`): 200ms for popovers and menus, 300ms for dialogs, 150ms for tooltips. Sheets slide in from their edge. Popovers get no extra slide.
- `ease-swift` (`cubic-bezier(0.175, 0.885, 0.32, 1.1)`, a slight overshoot) is available for transitions that need it.
- Everything respects `prefers-reduced-motion`: `globals.css` resets the scale and slide of `animate-in`/`animate-out`, so only the fade remains.

---

## 7. Components (shadcn/ui conventions)

Every control comes from `src/components/ui`. If a page needs a control that doesn't exist there yet, add the shadcn primitive (`npx shadcn add …`) and restyle it to this document. Don't hand-roll it in the page. The primitives carry the design, so pages compose them and add only layout classes (`flex`, `gap`, `w-full`, grid placement). They don't add colour, radius, border, shadow or font-weight overrides.

| Component                                                   | Spec                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Button**                                                  | `rounded-md text-sm font-medium`, colour transition only. `default`: ink fill (`bg-primary`), hover `bg-primary/90`. `secondary`: `bg-secondary`, hover `bg-accent`. `outline`: transparent with `shadow-border`, hover `bg-accent`. `ghost`: transparent, `text-muted-foreground`, hover `bg-accent text-foreground`. `destructive`: `bg-destructive text-destructive-foreground` (white text in light mode, ink text in dark mode, where white on the brighter red falls below 4.5:1), only for the confirming action of a destructive flow. `link`: `text-link`, underline on hover. Sizes `sm`/`default`/`lg`/`icon` per section 5 |
| **Input / Textarea / Select trigger**                       | `h-10 rounded-md bg-card px-3 text-sm shadow-border`. Placeholder `text-muted-foreground` (placeholders are text and need 4.5:1). Hover `shadow-[0_0_0_1px_var(--border-strong)]`. Focus: blue outline, offset 0. Invalid (`aria-invalid`): red ring plus error text below in `text-signal-red text-xs`                                                                                                                                                                                                                                                                                                                                |
| **Checkbox / Radio / Switch**                               | Unchecked: `shadow-border` on `bg-card` (switch track `bg-muted`). Checked: `bg-primary` (ink). No blue fills                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Card**                                                    | `rounded-xl bg-card shadow-raised` (or `shadow-border` inside a grid of equal cards). No CSS border. Header `p-6 pb-4`, title as card title style, description `text-sm text-muted-foreground`                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Dialog / Sheet / AlertDialog**                            | `rounded-xl bg-popover shadow-modal`. Backdrop `bg-background/80` (no black scrim, no blur). Title `text-heading`; the close button is a ghost icon button with `focus-ring`. Destructive confirmations use AlertDialog with a `destructive` confirm button                                                                                                                                                                                                                                                                                                                                                                            |
| **Dropdown / Popover / Select content / Command / Tooltip** | `rounded-xl bg-popover shadow-popover p-1`. Items `rounded-md px-2 py-1.5 text-sm`, hover/highlight `bg-accent`. Tooltip: `rounded-md bg-primary text-primary-foreground text-xs px-2 py-1`                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Badge**                                                   | Neutral by default: `rounded-full bg-secondary text-foreground text-xs font-medium px-2 h-5`. The `success`, `warning`, `info` and `destructive` variants add a leading 6px signal dot (`size-1.5`, smaller than the standalone 8px dot so it fits the 20px pill). No coloured fills. Count badges (unread, totals) also neutral                                                                                                                                                                                                                                                                                                       |
| **Table**                                                   | Tables usually sit in a `Card`, which gives the frame; the table itself has none. Header cells `h-10 text-xs font-medium text-muted-foreground` (no uppercase). Rows separated by `border-b border-border`, hover `bg-accent/50`. Selected row (`data-state=selected`): `bg-accent`, no edge stripe. Numbers in `tabular-nums`, IDs and tags in `font-mono`                                                                                                                                                                                                                                                                            |
| **Tabs**                                                    | Underline style: list has a `border-b` baseline. The active trigger is `text-foreground` with a 2px `--selection` underline, inactive ones `text-muted-foreground`. No pill or segmented background                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| **Alert**                                                   | `rounded-md bg-card shadow-border`, variants `destructive`, `warning`, `info`, `success` colour only the icon; the title stays `--foreground`, the description `--muted-foreground`. No coloured background                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Navigation (sidebar)**                                    | Items `rounded-md h-8 px-2 text-sm text-muted-foreground`, hover `bg-accent text-foreground`. Current item `text-foreground font-medium` with a 2px `--selection` bar                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Empty state**                                             | Centred in the content area: a 20px icon in `text-subtle-foreground`, a title in card title style, one line of `text-muted-foreground`, an optional primary button. One shared component                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Skeleton**                                                | `rounded-md bg-muted`, a gentle pulse that turns off with reduced motion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Link**                                                    | `text-link` with underline on hover (`underline-offset-4`). Links in tables and lists that point to a record (name columns) stay `text-foreground` with underline on hover                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

### Icons

- Sizes: 16px (`size-4`) in controls, menus, tables and inputs. 20px (`size-5`) in empty states and page-level actions. Nothing bigger in app UI.
- Stroke: 1.5px at 16px and 20px. Colour is `currentColor`, so icons inherit the text colour. No coloured icons except a signal colour on an alert icon.
- Icon-only buttons need an `aria-label` and a Tooltip.
- The icon library is `lucide-react`. `globals.css` sets every `.lucide` icon to a 1.5px stroke, so don't pass `strokeWidth`. For a heavier mark inside a small control (the checkbox tick), use a `stroke-[2.5]` class.

---

## 8. Dark mode

Dark mode is the same system with different token values, toggled by the `.dark` class on `<html>`. In components:

- Use only semantic tokens (`bg-card`, `text-muted-foreground`, `border-border`, `bg-signal-green`). Then there is nothing to override.
- Patching colours with `dark:` is a smell. Allowed only for images and third-party widgets (MapLibre, charts library internals) that can't read the tokens.
- No pure black (`#000`) or pure white text in dark mode. Use `--background` and `--foreground`.

---

## 9. Do and don't

`bun run lint:design` (`scripts/lint-design.ts`, part of the CI lint job) fails on palette colour classes, `font-bold` and heavier, `rounded-2xl`+, `shadow-lg`+, hover/press transforms, ring-based focus and `hover-lift`. Fix the code, don't loosen the rules; vendored files are listed in the script's skip list.

**Do**

- Compose screens from `src/components/ui` primitives and shared components (`StatusBadge`, `ConfirmDialog`/`useConfirm`, `DetailPrimitives`).
- Use semantic tokens for every colour, `shadow-border` / `shadow-raised` / `shadow-popover` / `shadow-modal` for edges and depth, `rounded-md` / `rounded-xl` for corners.
- Show state with a signal dot plus a neutral label.
- Keep focus visible with the blue outline on everything interactive.

**Don't**

- `font-bold`, `font-extrabold`, `font-black`.
- Tailwind palette colours in app code (`bg-blue-500`, `text-green-600`, `bg-red-50`, `text-gray-500`, `bg-white`, `text-black`), hex values in `className` or `style`.
- Coloured pill backgrounds, coloured table rows, coloured card backgrounds, gradients, glows, blur.
- Coloured edge stripes ("fingernails") on the side of cards, alerts, sections, table rows or nav items, whether drawn as an inset shadow (`shadow-[inset_2px_0_…]`) or a thick side border (`border-l-4`). Mark state with a dot or an icon instead.
- `rounded-2xl` and up, `shadow-lg` and up, CSS `border` around cards or overlays.
- `hover:scale-*`, `active:scale-*`, `hover:-translate-*`, `hover-lift`.
- `outline-none` without the focus outline, `focus:ring-*` variants.

---

## 10. Target tokens (Tailwind 4)

`src/app/globals.css` follows this shape. It follows the shadcn/ui Tailwind 4 convention (plain CSS variables plus `@theme inline`), so `npx shadcn add` output works without edits:

```css
@import "tailwindcss";
@custom-variant dark (&:where(.dark, .dark *));

:root {
  --background: #fafafa;
  --foreground: #171717;
  --card: #ffffff;
  --card-foreground: #171717;
  --popover: #ffffff;
  --popover-foreground: #171717;
  --primary: #171717;
  --primary-foreground: #ffffff;
  --secondary: #f2f2f2;
  --secondary-foreground: #171717;
  --muted: #f2f2f2;
  --muted-foreground: #666666;
  --subtle-foreground: #8f8f8f;
  --accent: #ebebeb;
  --accent-foreground: #171717;
  --destructive: #d93036;
  --destructive-foreground: #ffffff;
  --border: rgb(0 0 0 / 0.08);
  --border-strong: rgb(0 0 0 / 0.15);
  --input: rgb(0 0 0 / 0.08);
  --ring: #0068d6;
  --link: #0068d6;
  --selection: #0068d6;
  --signal-green: #398e4a;
  --signal-blue: #0062d1;
  --signal-amber: #c27803;
  --signal-red: #d93036;
  --signal-purple: #7820bc;
  --signal-teal: #067a6e;
  --signal-gray: #8f8f8f;
  --radius: 6px;
}

.dark {
  --background: #0a0a0a;
  --foreground: #ededed;
  --card: #111111;
  --card-foreground: #ededed;
  --popover: #111111;
  --popover-foreground: #ededed;
  --primary: #ededed;
  --primary-foreground: #0a0a0a;
  --secondary: #1a1a1a;
  --secondary-foreground: #ededed;
  --muted: #1a1a1a;
  --muted-foreground: #a1a1a1;
  --subtle-foreground: #707070;
  --accent: #1f1f1f;
  --accent-foreground: #ededed;
  --destructive: #e5484d;
  --destructive-foreground: #0a0a0a;
  --border: rgb(255 255 255 / 0.1);
  --border-strong: rgb(255 255 255 / 0.18);
  --input: rgb(255 255 255 / 0.1);
  --ring: #3b8eff;
  --link: #3b8eff;
  --selection: #3b8eff;
  --signal-green: #45a557;
  --signal-blue: #52aeff;
  --signal-amber: #ff990a;
  --signal-red: #e5484d;
  --signal-purple: #bf89ec;
  --signal-teal: #45dec5;
  --signal-gray: #707070;
}

@theme inline {
  --font-sans: var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif;
  --font-mono: var(--font-geist-mono), ui-monospace, SFMono-Regular, monospace;

  --color-background: var(--background);
  --color-foreground: var(--foreground);
  /* …one --color-* line per variable above (card, popover, primary, secondary,
	   muted, subtle-foreground, accent, destructive, border, border-strong, input,
	   ring, link, selection, signal-*) */

  --radius-sm: 4px;
  --radius-md: 6px;
  --radius-lg: 8px;
  --radius-xl: 12px;

  --shadow-border: 0 0 0 1px var(--border);
  --shadow-raised: 0 0 0 1px var(--border), 0 2px 2px rgb(0 0 0 / 0.04);
  --shadow-popover:
    0 0 0 1px var(--border), 0 1px 1px rgb(0 0 0 / 0.02),
    0 4px 8px -4px rgb(0 0 0 / 0.04), 0 16px 24px -8px rgb(0 0 0 / 0.06);
  --shadow-modal:
    0 0 0 1px var(--border), 0 1px 1px rgb(0 0 0 / 0.02),
    0 8px 16px -4px rgb(0 0 0 / 0.04), 0 24px 32px -8px rgb(0 0 0 / 0.06);

  --ease-swift: cubic-bezier(0.175, 0.885, 0.32, 1.1);
}
```

Every foreground/background pair in this file must pass WCAG AA (4.5:1 for text, 3:1 for the focus outline and signal dots against their surface). The pairs were checked with a contrast script when the tokens landed (0.20.0); check new tokens the same way.
