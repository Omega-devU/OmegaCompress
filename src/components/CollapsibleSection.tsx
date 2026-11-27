import { ReactNode, useEffect, useState } from "react";

export function CollapsibleSection({
  open,
  allowOverflow = false,
  children,
}: {
  open: boolean;
  allowOverflow?: boolean;
  children: ReactNode;
}) {
  const [overflowVisible, setOverflowVisible] = useState(open && allowOverflow);

  useEffect(() => {
    if (!open || !allowOverflow) {
      setOverflowVisible(false);
      return;
    }
    const id = window.setTimeout(() => setOverflowVisible(true), 165);
    return () => window.clearTimeout(id);
  }, [open, allowOverflow]);

  return (
    <div
      inert={!open}
      aria-hidden={!open}
      className={`grid transition-[grid-template-rows,opacity] duration-150 ease-out motion-reduce:transition-none ${
        open
          ? "grid-rows-[1fr] opacity-100"
          : "grid-rows-[0fr] opacity-0 pointer-events-none"
      }`}
    >
      <div className={overflowVisible ? "min-h-0" : "min-h-0 overflow-hidden"}>
        {children}
      </div>
    </div>
  );
}
