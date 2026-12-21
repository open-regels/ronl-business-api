import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Keyboard behaviour of a modal dialog: focus moves to `first` on open, stays
 * inside `panel`, Esc closes, and focus goes back to whatever held it when the
 * dialog opened -- or, when that is gone (the ⌘K palette unmounts before the
 * overlay mounts), to the fallback the caller names.
 */
export function useModalFocus(
  panel: RefObject<HTMLElement | null>,
  first: RefObject<HTMLElement | null>,
  onClose: () => void,
  returnFocus?: () => HTMLElement | null
): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const returnFocusRef = useRef(returnFocus);
  returnFocusRef.current = returnFocus;

  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null;
    first.current?.focus();
    return () => {
      const usable = trigger && trigger !== document.body && trigger.isConnected;
      (usable ? trigger : returnFocusRef.current?.())?.focus?.();
    };
  }, [first]);

  // On the document, not the dialog: focus can leave the panel without the
  // user moving it -- a click can unmount the button it was on, or drop it on
  // <body> -- and the modal must stay keyboard-operable then too.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !panel.current) return;
      const focusables = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (focusables.length === 0) return;
      const begin = focusables[0];
      const end = focusables[focusables.length - 1];
      const active = document.activeElement;
      if (!panel.current.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? end : begin).focus();
      } else if (e.shiftKey && active === begin) {
        e.preventDefault();
        end.focus();
      } else if (!e.shiftKey && active === end) {
        e.preventDefault();
        begin.focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [panel]);
}
