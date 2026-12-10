"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Toast } from "@/components/ui/Toast";
import { ko } from "@/messages/ko";

export function Overlays() {
  const [modal, setModal] = useState(false);
  const [toast, setToast] = useState(false);
  return (
    <>
      <Button onClick={() => setModal(true)}>{ko.devUi.openModal}</Button>
      <Button onClick={() => setToast(true)}>{ko.devUi.showToast}</Button>
      <Modal open={modal} onClose={() => setModal(false)} title={ko.devUi.modalTitle}>
        <p>{ko.devUi.modalText}</p>
        <Button variant="danger" onClick={() => setModal(false)}>
          {ko.devUi.danger}
        </Button>
      </Modal>
      {toast && <Toast tone="success">{ko.devUi.toastText}</Toast>}
    </>
  );
}
