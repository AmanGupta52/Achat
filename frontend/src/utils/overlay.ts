/**
 * Tiny stack of "things that should close on the Android back button" (the photo viewer, …).
 * Chat.tsx asks `closeTopOverlay()` first, so Back closes the photo instead of leaving the chat / app.
 */
const stack: Array<() => void> = [];

/** Register a close function while an overlay is open. Returns the unregister function. */
export const registerOverlay = (close: () => void): (() => void) => {
  stack.push(close);
  return () => {
    const i = stack.lastIndexOf(close);
    if (i >= 0) stack.splice(i, 1);
  };
};

/** Close the top-most overlay. Returns true if there was one (so the caller must not navigate). */
export const closeTopOverlay = (): boolean => {
  const close = stack[stack.length - 1];
  if (!close) return false;
  close();
  return true;
};
