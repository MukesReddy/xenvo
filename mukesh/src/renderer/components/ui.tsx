import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type TextareaHTMLAttributes,
} from 'react';
import { Icon, type IconName } from './Icon';

// --------------------------------------------------------------------- button

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'default' | 'primary' | 'ghost' | 'danger';
  size?: 'md' | 'sm';
  icon?: IconName;
  loading?: boolean;
  block?: boolean;
}

export function Button({
  variant = 'default',
  size = 'md',
  icon,
  loading = false,
  block = false,
  children,
  className = '',
  disabled,
  ...rest
}: ButtonProps) {
  const classes = [
    'btn',
    variant === 'primary' ? 'btn--primary' : '',
    variant === 'ghost' ? 'btn--ghost' : '',
    variant === 'danger' ? 'btn--danger' : '',
    size === 'sm' ? 'btn--sm' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');
  return (
    <button
      type="button"
      className={classes}
      disabled={disabled || loading}
      style={block ? { width: '100%' } : undefined}
      {...rest}
    >
      {loading ? <span className="spinner" aria-hidden="true" /> : icon ? <Icon name={icon} size={15} /> : null}
      {children}
    </button>
  );
}

export function IconButton({
  icon,
  label,
  className,
  ...rest
}: Omit<ButtonProps, 'children' | 'icon'> & { icon: IconName; label: string }) {
  // `className` must be merged before the spread, otherwise a caller-supplied
  // class would replace the button classes and strip the styling entirely.
  return (
    <button type="button" {...rest} className={`btn btn--ghost btn--icon ${className ?? ''}`} aria-label={label} title={label}>
      <Icon name={icon} size={16} />
    </button>
  );
}

// ---------------------------------------------------------------------- field

export function Field({
  label,
  hint,
  error,
  children,
  htmlFor,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="field">
      <label className="field__label" htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {hint && !error ? <span className="field__hint">{hint}</span> : null}
      {error ? (
        <span className="field__hint" style={{ color: 'var(--danger)' }} role="alert">
          {error}
        </span>
      ) : null}
    </div>
  );
}

export function TextInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const { className = '', ...rest } = props;
  return <input className={`input ${className}`} {...rest} />;
}

export function TextArea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const { className = '', ...rest } = props;
  return <textarea className={`textarea ${className}`} {...rest} />;
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
      <div style={{ display: 'grid', gap: 2 }}>
        <label htmlFor={id} style={{ fontWeight: 600, fontSize: 13 }}>
          {label}
        </label>
        {description ? <span className="small muted">{description}</span> : null}
      </div>
      <label className="toggle" style={disabled ? { opacity: 0.5 } : undefined}>
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        <span className="toggle__track">
          <span className="toggle__thumb" />
        </span>
      </label>
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: { value: T; label: string }[];
  onChange: (next: T) => void;
  ariaLabel: string;
}) {
  return (
    <div className="seg" role="group" aria-label={ariaLabel}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Badge({ tone = 'default', children }: { tone?: 'default' | 'accent' | 'ok' | 'warn' | 'danger'; children: ReactNode }) {
  const cls =
    tone === 'accent' ? 'badge badge--accent' : tone === 'ok' ? 'badge badge--ok' : tone === 'warn' ? 'badge badge--warn' : tone === 'danger' ? 'badge badge--danger' : 'badge';
  return <span className={cls}>{children}</span>;
}

export function StatusDot({ state }: { state: 'unconfigured' | 'unknown' | 'ok' | 'error' }) {
  const cls =
    state === 'ok' ? 'status-dot status-dot--ok' : state === 'error' ? 'status-dot status-dot--error' : state === 'unknown' ? 'status-dot status-dot--warn' : 'status-dot';
  const label = state === 'ok' ? 'Connected' : state === 'error' ? 'Error' : state === 'unknown' ? 'Not tested' : 'Not configured';
  return <span className={cls} role="img" aria-label={label} title={label} />;
}

export function Spinner({ label = 'Working' }: { label?: string }) {
  return (
    <span className="row" style={{ gap: 8, color: 'var(--text-muted)', fontSize: 12.5 }}>
      <span className="spinner" aria-hidden="true" />
      {label}
    </span>
  );
}

export function Alert({
  tone = 'default',
  icon,
  children,
}: {
  tone?: 'default' | 'danger' | 'warn' | 'accent';
  icon?: IconName;
  children: ReactNode;
}) {
  const cls = tone === 'danger' ? 'alert alert--danger' : tone === 'warn' ? 'alert alert--warn' : tone === 'accent' ? 'alert alert--accent' : 'alert';
  return (
    <div className={cls} role={tone === 'danger' ? 'alert' : undefined}>
      {icon ? <Icon name={icon} size={16} style={{ flex: '0 0 auto', marginTop: 2 }} /> : null}
      <div style={{ display: 'grid', gap: 4 }}>{children}</div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  body,
  actions,
}: {
  icon: IconName;
  title: string;
  body?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty__icon">
        <Icon name={icon} size={22} />
      </div>
      <div className="empty__title">{title}</div>
      {body ? <div className="empty__body">{body}</div> : null}
      {actions ? <div className="row" style={{ marginTop: 6 }}>{actions}</div> : null}
    </div>
  );
}

export function ProgressBar({ value, max, label }: { value: number; max: number; label?: string }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      {label ? (
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <span className="small muted">{label}</span>
          <span className="small mono faint">{pct}%</span>
        </div>
      ) : null}
      <div className="progress" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
        <span style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------- modal

export function Modal({
  title,
  onClose,
  children,
  footer,
  width,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    ref.current?.focus();
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        ref={ref}
        style={width ? { width } : undefined}
      >
        <div className="modal__header">
          <h2 className="modal__title">{title}</h2>
          <div style={{ flex: 1 }} />
          <IconButton icon="close" label="Close dialog" onClick={onClose} />
        </div>
        <div className="modal__body">{children}</div>
        {footer ? <div className="modal__footer">{footer}</div> : null}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  title,
  body,
  confirmLabel = 'Confirm',
  destructive = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  body: ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      title={title}
      onClose={onCancel}
      width={480}
      footer={
        <>
          <Button variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button variant={destructive ? 'danger' : 'primary'} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="small muted">{body}</div>
    </Modal>
  );
}

// --------------------------------------------------------------------- toasts

export type ToastKind = 'info' | 'success' | 'error';
export interface ToastItem {
  id: string;
  kind: ToastKind;
  message: string;
}

export function ToastStack({ toasts, onDismiss }: { toasts: ToastItem[]; onDismiss: (id: string) => void }) {
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast toast--${toast.kind}`}>
          <Icon
            name={toast.kind === 'error' ? 'warning' : toast.kind === 'success' ? 'check' : 'info'}
            size={15}
            style={{ flex: '0 0 auto', marginTop: 2, color: toast.kind === 'error' ? 'var(--danger)' : toast.kind === 'success' ? 'var(--ok)' : 'var(--accent)' }}
          />
          <div style={{ flex: 1 }}>{toast.message}</div>
          <button type="button" className="toast__close" onClick={() => onDismiss(toast.id)} aria-label="Dismiss notification">
            <Icon name="close" size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}

export interface ToastApi {
  info: (message: string) => void;
  success: (message: string) => void;
  error: (message: string) => void;
}

export function useToastQueue(): { toasts: ToastItem[]; api: ToastApi; dismiss: (id: string) => void } {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const dismiss = useCallback((id: string) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
    const timer = timers.current.get(id);
    if (timer) clearTimeout(timer);
    timers.current.delete(id);
  }, []);

  const push = useCallback(
    (kind: ToastKind, message: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((current) => [...current.slice(-3), { id, kind, message }]);
      const timer = setTimeout(() => dismiss(id), kind === 'error' ? 9000 : 5000);
      timers.current.set(id, timer);
    },
    [dismiss],
  );

  useEffect(() => () => {
    for (const timer of timers.current.values()) clearTimeout(timer);
  }, []);

  const api = useMemo<ToastApi>(
    () => ({
      info: (message: string) => push('info', message),
      success: (message: string) => push('success', message),
      error: (message: string) => push('error', message),
    }),
    [push],
  );

  return { toasts, api, dismiss };
}

// ------------------------------------------------------------------- context

export const ToastContext = createContext<ToastApi>({
  info: () => undefined,
  success: () => undefined,
  error: () => undefined,
});

export function useToast(): ToastApi {
  return useContext(ToastContext);
}

export function CheckLine({
  checked,
  onChange,
  label,
  id,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  id?: string;
}) {
  const generated = useId();
  const inputId = id ?? generated;
  return (
    <div className="row" style={{ alignItems: 'flex-start', gap: 10 }}>
      <input
        id={inputId}
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        style={{ width: 16, height: 16, marginTop: 3, accentColor: 'var(--accent)' }}
      />
      <label htmlFor={inputId} style={{ fontSize: 13, cursor: 'pointer' }}>
        {label}
      </label>
    </div>
  );
}
