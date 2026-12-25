import React from 'react';

export enum ToastKind {
  Success = 'success',
  Error = 'error',
}

interface Props {
  toast: { message: string; kind: ToastKind } | null;
}

export function Toast({ toast }: Props) {
  if (!toast) return null;
  return (
    <div
      id="toast"
      className={toast.kind}
      role={toast.kind === ToastKind.Error ? 'alert' : 'status'}
    >
      {toast.message}
    </div>
  );
}