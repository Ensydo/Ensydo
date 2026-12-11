# Support Ensydo at the sidebar's bottom, in the brand's gradient

- **Servers without billing show "Support Ensydo" at the very bottom of the sidebar** (desktop;
  the phone's drawer above the account; the slot bar's Browse at the bottom of its sidebar above
  the tools), in the brand's colours (Button's `brand`, kit.css `brand-label`; colours from
  `lib/brand.ts`, never picked by hand). **Why:** the About row alone was out of sight; its own
  coral-to-pink stopped matching the brand once the brand changed.
- **The page's own surface, label and icon in the brand's gradient** (user, 2026-12-09, picked
  from variants: a filled gradient with dark ink read dull, white on it needed the blue held to
  70 %, which looked "super ugly"): the gradient's two colours at a lightness that reads on the
  page (`labelL`; the far end a little under 4.5:1, his pick). On the desktop its bottom meets the
  sheet's, with the sheet's shadow, so it reads as a small sheet of its own.
- **It opens Settings › Support Ensydo**, a page of its own with what support is for, the link out
  and the switch (user, 2026-12-09). **Why:** a page with the details before leaving the app.
- **The same servers for the button and the page, one switch:** not on servers that sell sync, not
  in the Play build, not in local mode; Settings › Support Ensydo's "Show Support Ensydo" (synced
  `supportPrompts`) hides it on every device. **Why:** one switch for every support prompt.
- **Named "Support", never "Donate" or "Purchase"**, in the texts ("Unterstützen") and the server
  settings (`ENSYDO_SUPPORT`, `ENSYDO_SUPPORT_URL`). **Why:** nothing is locked behind it.
