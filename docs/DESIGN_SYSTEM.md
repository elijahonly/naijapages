# NaijaPages design system

The homepage uses a midnight backdrop and a jade relief map. The Nigeria silhouette carries the flag’s three
equal green, white and green bands in the header, footer and icons. Inner pages use indigo, ivory and brass.

Source of truth: `src/styles/theme.css` (tokens) and `src/styles/base.css` (base styles and utilities).

## Colour

| Family | Role | Key values |
| --- | --- | --- |
| **Ink** | Neutrals (text, borders, surfaces). Cool, indigo-tinted; replaces Tailwind `slate`. | `ink-50 #f6f7fb` … `ink-900 #121933`, `ink-950 #0a1022` |
| **Jade** | Search, verification and the map relief. Replaces `emerald`. | `jade-600 #0d7d5d` (default action), `jade-700` hover |
| **Brass** | The one accent: hover, selection, the single primary call to action per view. Replaces `amber`. | `brass-400 #dcab45`, `brass-300` hover |
| **Adire** | Inner-page bands and dark surfaces. | `adire-700 #26356f`, `adire-800 #1b2757`, `adire-900 #131c42` |
| **Ivory** | Type on dark surfaces. | `ivory #f2ecdf` |

`slate`, `emerald` and `amber` are deliberately re-pointed at Ink, Jade and Brass in `@theme`, so the ~3,000 existing
usages (modals, forms, the admin console) take the new identity without being edited. In new code use `ink-*`, `jade-*`
and `brass-*`.

Contrast: `ink-400` (`#838cad`) is ≥ 3:1 on white, which is enough for icons and placeholders but not for body text.
An automated axe audit runs over every public route in both themes (see the verification notes in the project report);
any new colour pairing should be checked the same way.

## Typography

* **Display:** Fraunces (variable, `opsz` axis). Utilities: `type-display` (hero), `type-title` (section titles),
  `type-subtitle`. The optical size is pinned per utility so every display line has the same cut.
* **UI:** Plus Jakarta Sans (variable).
* Both are SIL OFL, self-hosted through `@fontsource-variable` (no third-party font requests), and were chosen after a
  glyph-by-glyph check for the Naira sign (₦) and the Yoruba, Igbo and Hausa letters that appear in business names.
* Weights are calmer than the old UI: `bold` 650, `extrabold` 700, `black` 740.
* Headings use `text-wrap: balance`, paragraphs `text-wrap: pretty`.

## Layout, shape, elevation

* **Container:** `<Container>` is the only page gutter: `max-w-[1240px]`, `px-5 sm:px-8 lg:px-10`, so edges line up
  down the whole page.
* **Breakpoints:** Tailwind defaults (`sm` 640, `md` 768, `lg` 1024, `xl` 1280). Mobile first; every grid starts at one
  column.
* **Radius:** `sm` 6 px, `md` 8, `lg` 12, `xl` 16, `2xl` 20, `3xl` 28. Buttons and pills are fully round.
* **Shadows:** indigo-tinted (`rgb(10 16 34 / …)`), never pure black, `xs` to `2xl`. Used for floating layers, not on
  every card.

## Components (`src/components/ui`)

| Component | Notes |
| --- | --- |
| `Button`, `ButtonLink` | Variants `primary`, `brass`, `jade`, `outline`, `ghost`, `glass`; sizes `sm` 36 px, `md` 44 px, `lg` 52 px. `loading` state built in. |
| `Link` | Router-aware anchor that keeps real `href`s (middle-click, copy link, crawlers all work). |
| `Container`, `PageBand` | Page gutter and the dark band that opens every inner page (`data-hero` lets the header sit transparent over it). |
| `SectionHeading` | Title + description + action, `tone` for light or dark sections. |
| `SelectPill`, `TogglePill` | Filter controls; toggles expose `aria-pressed`. |
| `VerifiedBadge`, `Breadcrumbs`, `EmptyState`, `Skeleton`, `BusinessThumb` | Status, wayfinding, empty/loading states, image-or-initial thumbnail. |

Surface utilities: `stage-pattern` (a faint adire "oniko" ring pattern), `glass` and `glass-light` (translucent blurred
panels), `skeleton` (shimmer).

## Motion

* The 3D map starts overhead and settles into a tilted view in about two seconds. States rise outward from
  Abuja as light traces the border from Lagos. Listing counts control the brightness and height of each state.
* An idle light trail connects Lagos, Abuja, Kano and Port Harcourt. Hover or keyboard focus lifts a
  state and shows its listing count. A click or tap centres and enlarges the state over 620 ms, and
  limits the homepage search to that state. Both renderers use the same easing and framing.
* A double-click or double-tap moves closer over 340 ms and opens the directory. Browsers with View
  Transitions also crossfade into the state page. Enter and **Open directory** remain available.
* Each state and the FCT use the same renderer in their directory header. The map keeps the state's
  proportions and its capital pin follows the surface through a full turn. Double-tap or press Enter to
  jump to listings. The SVG fallback keeps these navigation gestures.
* Pause or reduced motion skips the opening, idle effects and navigation delay. The low-power 3D profile
  omits continuous camera movement, city trails and ambient ripples.

## Dark mode

Keyed off the `.dark` class (`@custom-variant dark`), switched in the account menu, stored on the device, and applied
before first paint in `src/main.tsx` to avoid a flash. (The original app added the class but nothing was styled against
it, so the switch did nothing; it now works everywhere.)

## Accessibility defaults

* A visible focus ring on every interactive element (`--focus-ring`: jade on light, brass on dark surfaces).
* Skip link to `<main>`, focus returned to the opener when a dialog or the search overlay closes, focus trapped inside
  open dialogs (`useFocusTrap`), Escape closes the top-most layer only.
* Buttons are 36 / 44 / 52 px tall and icon buttons 40 px; no horizontal overflow from 360 px up.
* Both renderers support arrow-key navigation. Enter opens the directory, Space previews a state and Escape
  clears it. A live region announces the focused state, and a native selector provides the same destinations.
