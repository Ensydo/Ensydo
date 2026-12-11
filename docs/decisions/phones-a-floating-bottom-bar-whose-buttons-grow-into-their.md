# Phones: a floating bottom bar whose buttons grow into their menus

> **Superseded in part:** pulling down to search is back on phones (`lib/pull-search.ts`), beside the bar's Search.

On phones the main buttons are a floating bar at the bottom (which buttons it holds is in `MobileNav.svelte`). How its menus open:

- **One motion or a tap:** pressed and slid up, the item under the finger lights and letting go picks it; tapped, the menu stays open (the button turns into an X, the others dim). Each item takes the whole screen width at its height (halfway to its neighbours) as a target, but only the item itself lights. Held at a scrolling box's edge it scrolls. Back, a tap outside or the X closes it.
  **Why:** the pull gestures it replaced (pulling down for Search) were awkward.
- **The bar itself grows into the menu's card** (`[data-nav-surface]`, one element, Web Animations on its edges and radius with the end style set first, so nothing jumps when it ends); its items rise in, nearest first, and fade before it shrinks over them. Switching menus fades the old items first. Reduced motion: fades only.
- **Typing in a card in place, the bar and the Undo fade out instead of vanishing.**
