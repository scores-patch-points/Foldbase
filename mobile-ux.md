# Phone UX: the rules Foldbase follows

The aim: someone who uses Google Drive, Airtable or Notion on a phone should not have to learn anything.

## Where each habit comes from
| Habit | Taken from | Here |
|---|---|---|
| Opens on a list of everything, newest change first, with filter chips and a ⋮ per row | Drive | Home |
| A round **+** at the bottom right opens a sheet of things to make | Drive (Material's floating action button) | everywhere you can make something; on a table it makes a record |
| The workspace name at the top is the switcher | Notion | space name, with search and you beside it |
| Records are cards; a record opens as a form | Airtable | tables on a phone |
| Choices and actions rise from the bottom | all three | New, spaces, item actions, record, history, comments |

The "Taken from" column rests on familiarity with those apps, not on a study of them.

## Rules (each is checkable)
1. **Bar = places, not actions**, three to five of them, six once an email is connected (Home, Shared, Chat, Mail, Browser, Feeds). (Material: 3–5 destinations; Apple: tab bars move between top-level sections.) Making things is the + button.
2. **A finger target is at least 44×44** (Apple's guidance; WCAG 2.2 AA asks at least 24×24). Links inside a sentence are the exception.
3. **Text you type in is at least 16px**, so a phone does not zoom on focus.
4. **Every control has a name**, including picture-only ones.
5. **One kind of overlay:** a bottom sheet with a close button, closed by tapping outside or by the back gesture. Nothing opens a second menu behind it, and nothing opens off screen.
6. **Undo before "are you sure"** for anything that can be brought back (deleting, archiving). A question, naming the consequence, only for what cannot (removing a device or a space).
7. **Only your sections** appear, in menus and in search.
8. **Quiet when well:** saving and syncing speak only when they take longer than usual or fail.
9. **As few words as possible.** A label is one to three words. Nothing explains what a label, an icon or the layout already says. One short line of help at most, and only where a mistake would cost something. Cut before you add.

## Space
Air is the cost here: a phone screen is short. These rules keep the person's own material on screen.

1. **One header, 52px.** No second bar under it: no breadcrumbs on a phone (a table or document gets one title line with a back arrow).
2. **No heading that repeats the bar.** Home, Notes, Files, Docs, Tables and Settings are named by the highlighted tab; their heading is kept for screen readers only.
3. **At most one row of controls above the material.** Making things lives on the + button, not in a composer at the top. Explanations under headings are dropped.
4. **12px side gutter, once.** Lists run edge to edge. Nothing nests a second gutter inside it.
5. **Spacing comes in 4, 8 and 12.** Cards pad 10-12; list rows are 52px.
6. **Shrink the air, never the target.** A control may look smaller than its 44px touch area (the filter chips do).
7. **A budget:** the first item of your own material starts within 120px of the top (a document or table, which adds a title line and tools or tabs, within 160px).

**At desktop width** the same rules hold: a 44px breadcrumb bar that is not repeated by a heading, 16px gutters, list rows of about 42px on one line, and an empty state that is one line, not a large box.

| First item starts at (of 812px) | before | after |
|---|---|---|
| Home (list) | 192 | 107 |
| Notes | 304 | 113 |
| Files | 195 | 113 |
| Settings | 158 | 94 |
| Table (records) | 239 | 153 |
| Document | 241 | 158 |

With a seeded space, list rows visible without scrolling: Home 8 → 12, Notes 3 → 8 cards.

## Measured (headless Chrome, 375×812, 2026-12-05, one seeded space, 15 screens and sheets)
| | before | after |
|---|---|---|
| controls checked | 193 | 224 |
| under 44×44 | 105 | 5 (links inside the Drive setup sentences) |
| under 24×24 | 10 | 0 |
| without a name | 14 | 0 |
| text fields under 16px | 3 | 0 |

Not measured: a real phone, a screen reader, or any person using it.

## Sources
- Android, layout and navigation patterns: https://developer.android.com/design/ui/mobile/guides/layout-and-content/layout-and-nav-patterns
- Apple HIG, tab bars: https://developer.apple.com/design/human-interface-guidelines/tab-bars
- Apple, design tips (hit targets): https://developer.apple.com/design/tips/
- W3C, WCAG 2.2 target size (minimum): https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html
- Nielsen Norman Group, bottom sheets: https://www.nngroup.com/articles/bottom-sheet/
- Nielsen Norman Group, confirmation dialogs: https://www.nngroup.com/articles/confirmation-dialog/

## Still to do
Swipe actions on rows; sharing a single item from its ⋮ (needs narrower keys, see sharing-levels.md); the desktop layout has not had this pass.
