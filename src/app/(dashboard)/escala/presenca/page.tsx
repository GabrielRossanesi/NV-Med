'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import AccessGuard from '@/components/AccessGuard';
import { useStore } from '@/store/useStore';
import AttendanceReport from '@/components/schedule/AttendanceReport';
import AttendanceQueue from '@/components/schedule/AttendanceQueue';

export default function AttendancePage() {
  const organization = useStore(state => state.activeOrganizationId);
  return <AccessGuard requiredPermission="escala" action="approve"><div className="space-y-5">
    <header className="border-b border-border pb-4">
      <Link href="/escala" className="text-sm font-semibold text-primary underline">Voltar à escala</Link>
      <Link href="/escala/check-in" className="ml-4 text-sm font-semibold text-primary underline">Check-in / Check-out</Link>
      <h1 className="mt-2 text-2xl font-bold">Presença</h1>
    </header>
    <Suspense fallback={<p role="status" className="text-sm">Consultando presença…</p>}><AttendanceReport organization={organization}/></Suspense>
    <details className="nv-panel space-y-3 p-4">
      <summary className="cursor-pointer font-semibold">Revisão de presença</summary>
      <AttendanceQueue key={organization} organization={organization}/>
    </details>
  </div></AccessGuard>;
}
