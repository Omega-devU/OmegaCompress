import { useLayoutEffect, useRef, type ReactNode } from "react";

export function Modal({ title, onClose, children, alignTop = false }: {
  title: string;
  onClose?: () => void;
  children: ReactNode;
  alignTop?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const previous = document.activeElement;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => {
      dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={title}
      aria-modal="true"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        onClose?.();
      }}
      onKeyDown={(event) => {
        const dialog = event.currentTarget;
        if (event.key !== "Tab" || event.defaultPrevented ||
            !(event.target instanceof Element) || event.target.closest("dialog") !== dialog) return;
        const controls = Array.from(dialog.querySelectorAll<HTMLElement>(
          'button, input, select, textarea, a[href], [tabindex]',
        )).filter((control) => control.tabIndex >= 0 && !control.matches(":disabled") &&
          control.closest("dialog") === dialog && !control.closest("[inert]") &&
          control.getClientRects().length > 0 && getComputedStyle(control).visibility === "visible");
        if (controls.length === 0) return;
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (event.shiftKey ? event.target === first : event.target === last) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-y-auto bg-transparent p-0 text-inherit backdrop:bg-black/60 backdrop:backdrop-blur-xs"
    >
      <div
        onClick={(event) => { if (event.target === event.currentTarget) onClose?.(); }}
        className={`flex min-h-full justify-center p-4 ${alignTop ? "items-start pt-[7dvh]" : "items-center"}`}
      >
        <div
          onClick={(event) => { if (event.target === event.currentTarget) onClose?.(); }}
          className="modal-panel-in w-full flex justify-center"
        >
          {children}
        </div>
      </div>
    </dialog>
  );
}
