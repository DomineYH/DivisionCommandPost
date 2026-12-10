"use client";

import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { ko } from "@/messages/ko";
import { Button } from "./Button";
import styles from "./Modal.module.css";

const focusable =
  'button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

// showModal()이 바깥을 inert로 만들고 Esc로 닫는다. Tab이 브라우저 UI로 빠지지 않게 처음과 끝을 잇는다.
// 본문을 눌러 초점이 <dialog> 자체에 있을 때도 양쪽 끝으로 보낸다.
function trapTab(e: KeyboardEvent<HTMLDialogElement>) {
  if (e.key !== "Tab") return;
  const items = e.currentTarget.querySelectorAll<HTMLElement>(focusable);
  const first = items[0];
  const last = items[items.length - 1];
  const edge = e.shiftKey ? first : last;
  if (document.activeElement !== edge && document.activeElement !== e.currentTarget) return;
  e.preventDefault();
  (e.shiftKey ? last : first).focus();
}

export function Modal({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog ref={ref} className={styles.modal} aria-labelledby={titleId} onClose={onClose} onKeyDown={trapTab}>
      <div className={styles.head}>
        <h2 id={titleId}>{title}</h2>
        {/* close 이벤트가 onClose를 한 번 부른다 */}
        <Button onClick={() => ref.current?.close()}>{ko.ui.close}</Button>
      </div>
      {children}
    </dialog>
  );
}
