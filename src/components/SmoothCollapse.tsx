import React from "react";

interface SmoothCollapseProps {
  open: boolean;
  children: React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
}

/**
 * Smoothly expands and collapses its children using a CSS grid-row transition
 * without layout jumps or height hardcoding.
 */
export const SmoothCollapse: React.FC<SmoothCollapseProps> = ({
  open,
  children,
  className,
  style,
}) => {
  return (
    <div
      className={`smooth-collapse${className ? ` ${className}` : ""}`}
      data-open={open}
      aria-hidden={!open}
      style={style}
    >
      <div className="smooth-collapse-inner">
        <div className="smooth-collapse-body">{children}</div>
      </div>
    </div>
  );
};
