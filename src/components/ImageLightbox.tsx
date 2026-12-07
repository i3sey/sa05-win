import React, { useEffect, useState } from "react";
import { Button, Text, tokens } from "@fluentui/react-components";
import { DismissRegular } from "@fluentui/react-icons";

interface ImageLightboxProps {
  open: boolean;
  src: string;
  alt: string;
  title: string;
  isDark: boolean;
  onClose: () => void;
}

/**
 * Full-size screenshot preview modal with smooth enter/exit backdrop and zoom transitions.
 */
export const ImageLightbox: React.FC<ImageLightboxProps> = ({
  open,
  src,
  alt,
  title,
  isDark,
  onClose,
}) => {
  const [rendered, setRendered] = useState(open);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (open) {
      setRendered(true);
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setVisible(true));
      });
      return () => {
        cancelAnimationFrame(raf1);
        cancelAnimationFrame(raf2);
      };
    }

    setVisible(false);
    const timer = window.setTimeout(() => setRendered(false), 220);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!rendered) return null;

  return (
    <div
      className="browser-lightbox-backdrop"
      data-visible={visible}
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className="browser-lightbox-dialog"
        data-visible={visible}
        style={{
          backgroundColor: isDark ? "#202024" : "#ffffff",
          border: `1px solid ${tokens.colorNeutralStroke1}`,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row-between">
          <Text weight="semibold" size={300}>
            {title}
          </Text>
          <Button
            appearance="subtle"
            size="small"
            aria-label="Закрыть"
            icon={<DismissRegular />}
            onClick={onClose}
          />
        </div>
        <img src={src} alt={alt} className="browser-lightbox-img" />
      </div>
    </div>
  );
};
