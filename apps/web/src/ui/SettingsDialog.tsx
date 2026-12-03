import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from './Primitives';
import './settings-dialog.css';

export function SettingsDialog({
  title,
  onClose,
  busy = false,
  children,
}: {
  title: string;
  onClose: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  const element = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = element.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return createPortal(
    <dialog
      className="settings-dialog"
      aria-label={title}
      ref={element}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header>
        <h2>{title}</h2>
        <Button size="sm" variant="quiet" disabled={busy} onClick={onClose}>
          关闭
        </Button>
      </header>
      {children}
    </dialog>,
    document.body,
  );
}
