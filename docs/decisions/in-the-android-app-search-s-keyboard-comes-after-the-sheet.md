# In the Android app, search's keyboard comes after the sheet

- **In the Android app, opening Search doesn't prime the keyboard in the tap.** The sheet slides in, then focuses its field (`BottomSheet`'s `onopened`, `keyboardOnFocus` in `keyboard.svelte.ts`), and the keyboard rises after it. Browsers keep `primeKeyboard`.
  **Why:** the WebView resizes for the keyboard as it starts to rise (Capacitor pads it natively), and that resize landed mid-slide: on a Galaxy S23 the screen froze ~75 ms and the sheet jumped in 4 frames. The app's WebView opens the keyboard on any `focus()`, not only within a tap, so it needs no stand-in.
