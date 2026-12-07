import { ReactNode, useEffect, useState } from "react";

export function CollapsibleSection({
  open,
  allowOverflow = false,
  unmountOnClose = false,
  children,
}: {
  open: boolean;
  allowOverflow?: boolean;
  unmountOnClose?: boolean;
  children: ReactNode | (() => ReactNode);
}) {
  const [overflowVisible, setOverflowVisible] = useState(open && allowOverflow);
  const [keepMounted, setKeepMounted] = useState(open);

  useEffect(() => {
    if (!unmountOnClose) return;
    if (open) {
      setKeepMounted(true);
      return;
    }
    const id = window.setTimeout(() => setKeepMounted(false), 250);
    return () => window.clearTimeout(id);
  }, [open, unmountOnClose]);

  useEffect(() => {
    if (!open || !allowOverflow) {
      setOverflowVisible(false);
      return;
    }
    const id = window.setTimeout(() => setOverflowVisible(true), 230);
    return () => window.clearTimeout(id);
  }, [open, allowOverflow]);

  return (
    <div
      inert={!open}
      aria-hidden={!open}
      className={`grid transition-[grid-template-rows,opacity] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
        open
          ? "grid-rows-[1fr] opacity-100"
          : "grid-rows-[0fr] opacity-0 pointer-events-none"
      }`}
    >
      <div className={overflowVisible ? "min-h-0" : "min-h-0 overflow-hidden"}>
        {(!unmountOnClose || open || keepMounted) && (typeof children === "function" ? children() : children)}
      </div>
    </div>
  );
}
