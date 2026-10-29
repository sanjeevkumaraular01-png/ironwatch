import { redirect } from 'next/navigation';

/** The KVM page is now the Console page. */
export default function KvmRedirect() {
  redirect('/console');
}
