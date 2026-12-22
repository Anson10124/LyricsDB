import { useEffect, type RefObject } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keyboard focus for a dialog that covers the page: it moves into the dialog as
 * it opens (to `initial`, else the dialog itself, which needs tabIndex={-1}),
 * Tab goes round inside it, and closing returns it to whatever had it before.
 */
export function useDialogFocus(
  open: boolean,
  dialog: RefObject<HTMLElement | null>,
  initial: RefObject<HTMLElement | null> = dialog,
) {
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement;
    initial.current?.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      const root = dialog.current;
      if (event.key !== "Tab" || event.defaultPrevented || !root) return;
      const stops = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
        (el) => el.tabIndex >= 0 && el.offsetParent !== null,
      );
      const first = stops[0];
      const last = stops.at(-1);
      if (!first || !last) return;
      const at = document.activeElement;
      const atEdge = event.shiftKey ? at === first || at === root : at === last;
      if (atEdge || !root.contains(at)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      if (opener instanceof HTMLElement) opener.focus({ preventScroll: true });
    };
  }, [open, dialog, initial]);
}
