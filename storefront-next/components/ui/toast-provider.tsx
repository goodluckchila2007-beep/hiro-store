'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';

type ToastKind = 'success' | 'error' | 'info';
type ToastInput = { title: string; description?: string; kind?: ToastKind };
type ToastItem = ToastInput & { id: number };
type ToastContextValue = { toast: (input: ToastInput) => void };
const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const toast = useCallback((input: ToastInput) => {
    const id = Date.now() + Math.random();
    setItems(current => [...current.slice(-3), { ...input, id }]);
  }, []);

  useEffect(() => {
    if (!items.length) return;
    const timers = items.map(item => window.setTimeout(() => {
      setItems(current => current.filter(entry => entry.id !== item.id));
    }, 3600));
    return () => timers.forEach(window.clearTimeout);
  }, [items]);

  return <ToastContext.Provider value={{ toast }}>
    {children}
    <div className="hiro-toast-stack" aria-live="polite" aria-atomic="false">
      {items.map(item => <div className={`hiro-toast ${item.kind || 'success'}`} key={item.id} role={item.kind === 'error' ? 'alert' : 'status'}>
        <span className="hiro-toast-icon" aria-hidden="true">{item.kind === 'error' ? '!' : item.kind === 'info' ? 'i' : '✓'}</span>
        <span className="hiro-toast-copy"><b>{item.title}</b>{item.description && <small>{item.description}</small>}</span>
        <button type="button" aria-label="Dismiss notification" onClick={() => setItems(current => current.filter(entry => entry.id !== item.id))}>×</button>
      </div>)}
    </div>
  </ToastContext.Provider>;
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside ToastProvider.');
  return context;
}
