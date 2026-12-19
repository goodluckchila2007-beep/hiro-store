import { redirect } from 'next/navigation';

export default function OrdersPage() {
  redirect('/account?tab=My%20orders');
}
