## Philosophy (draft for owner confirmation)

- Help people managing multiple Rex windows see which agents need attention without opening each terminal.
- Keep the board compact. Show one card per Rex window and keep its panes together.
- Let agent activity update Working and Needs me. Only the user marks a card Done.

## Keyboard shortcuts

When adding or changing a common action with a keyboard shortcut, show the macOS key symbols in small, legible text immediately after the button label, e.g. `New card ⌘N` or `Mark done ⌘D`. Users should be able to discover the shortcut without hovering. A tooltip alone is not enough (see the New card fix in `196a4d8`).

Keep the hint and `aria-keyshortcuts` aligned with the active binding. If the button changes actions, update or remove the hint. Don’t show a shortcut for an unbound action.
