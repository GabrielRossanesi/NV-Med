import { BrandLogo } from './BrandLogo';

export function SessionSplash({ ready }: { ready: boolean }) {
  return <div className="nv-splash" data-ready={ready} aria-hidden={ready} role="status">
    <BrandLogo size={156} />
    <span className="nv-progress" aria-hidden="true"/>
    <span className="sr-only">Carregando sua sessão…</span>
  </div>;
}

export function LoadingRows({ label, rows = 4 }: { label: string; rows?: number }) {
  return <div role="status" className="nv-placeholder space-y-3 py-3">
    <span className="sr-only">{label}</span>
    {Array.from({ length: rows }, (_, index) => <div key={index} aria-hidden="true"
      className="flex min-h-11 items-center justify-between gap-4 rounded-lg border border-border px-3">
      <span className="h-3 w-2/5 rounded bg-surface-muted"/>
      <span className="hidden h-3 w-1/4 rounded bg-surface-muted sm:block"/>
      <span className="h-5 w-16 rounded bg-surface-muted"/>
    </div>)}
  </div>;
}

export function WorkspaceSkeleton({ path = '' }: { path?: string }) {
  const calendar = path === '/escala';
  const metrics = ['/dashboard', '/medicos', '/financeiro', '/relatorios'].includes(path);
  return <div className="space-y-5">
    <div className="h-9 w-60 max-w-full rounded-lg bg-surface-muted"/>
    {metrics && <div className="nv-placeholder grid grid-cols-2 gap-3 lg:grid-cols-4">
      {[1,2,3,4].map(index => <div key={index} className="nv-panel space-y-4 p-4">
        <div className="h-8 w-14 rounded bg-surface-muted"/>
        <div className="h-4 w-4/5 rounded bg-surface-muted"/>
        <div className="h-3 w-2/3 rounded bg-surface-muted"/>
      </div>)}
    </div>}
    {calendar && <div className="nv-placeholder grid grid-cols-1 gap-3 sm:grid-cols-3">
      {[1,2,3].map(index => <div key={index} className="h-11 rounded-lg bg-surface-muted"/>)}
    </div>}
    <div className={path === '/dashboard' ? 'grid gap-4 lg:grid-cols-2' : ''}>
      <div className="nv-panel px-4"><LoadingRows label="Carregando dados da tela…" rows={calendar ? 6 : 5}/></div>
      {path === '/dashboard' && <div aria-hidden="true" className="nv-panel hidden p-4 lg:block">
        <div className="h-28 rounded-xl bg-surface-muted"/>
      </div>}
    </div>
  </div>;
}
