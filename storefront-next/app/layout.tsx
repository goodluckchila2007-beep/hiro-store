import type { Metadata } from 'next';
import './globals.css';
import { ToastProvider } from '@/components/ui/toast-provider';

export const metadata: Metadata = {
  title: 'Hiro Store — Your Game. Your World. Your Store.',
  description: 'A premium destination for game top-ups, passes and digital goods.',
  applicationName: 'Hiro Store',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body><ToastProvider>{children}</ToastProvider></body></html>;
}
