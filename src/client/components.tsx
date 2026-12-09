import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
export function Logo() {
  return (
    <span className="wordmark">
      <svg
        width="31"
        height="31"
        viewBox="0 0 40 40"
        fill="none"
        aria-hidden="true"
      >
        <ellipse
          cx="20"
          cy="20"
          rx="17"
          ry="9"
          transform="rotate(-42 20 20)"
          stroke="currentColor"
          strokeWidth="2.3"
        />
        <circle cx="31" cy="10" r="4" fill="currentColor" />
        <circle cx="19" cy="21" r="2" fill="currentColor" />
      </svg>
      orbit
    </span>
  );
}
export function Modal({
  title,
  children,
  close,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className={wide ? "modal wide" : "modal"}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="modal-header">
        <h2>{title}</h2>
        <button
          className="icon-button"
          aria-label="Close dialog"
          onClick={close}
        >
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function Empty({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-orbit" aria-hidden="true">
        ◌
      </div>
      <h3>{title}</h3>
      <p>{children}</p>
    </div>
  );
}
