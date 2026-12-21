'use client';

import { useState } from 'react';

export type GeoPoint = { latitude: number; longitude: number };
type Center = GeoPoint & { radius: number };
type AttendancePin = GeoPoint & { label: string; detail: string; kind: 'in' | 'out' };

const width = 420;
const height = 230;
const earthCircumference = 40075017;
const latitudeLimit = 85.05112878;
const radians = (degrees: number) => degrees * Math.PI / 180;
const projected = ({ latitude, longitude }: GeoPoint, scale: number) => {
  const sin = Math.sin(radians(Math.max(-latitudeLimit, Math.min(latitudeLimit, latitude))));
  return { x: (longitude + 180) / 360 * scale, y: (.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale };
};

export default function AttendanceMap({ centers, pins = [], onMove, streetMap = false }: {
  centers: Center[]; pins?: AttendancePin[]; onMove?: (point: GeoPoint) => void; streetMap?: boolean;
}) {
  const [selected, setSelected] = useState<number | undefined>();
  const [zoomChange, setZoomChange] = useState(0);
  const [tilesVisible, setTilesVisible] = useState(false);
  const [dragging, setDragging] = useState(false);
  const origin = centers[0] ?? pins[0];
  if (!origin) return null;
  const metersPerDegree = earthCircumference / 360;
  const lonFactor = Math.max(.01, Math.cos(radians(origin.latitude)));
  const points = [...centers, ...pins];
  const reach = Math.max(40, ...centers.map(point => point.radius), ...points.map(point =>
    Math.hypot(point.latitude - origin.latitude, (point.longitude - origin.longitude) * lonFactor) * metersPerDegree));
  const zoom = Math.max(1, Math.min(19, Math.floor(Math.log2(82 * earthCircumference * lonFactor / (256 * reach))) + zoomChange));
  const size = 256 * 2 ** zoom;
  const center = projected(origin, size);
  const tiles = [];
  if (streetMap && tilesVisible) {
    for (let x = Math.floor((center.x - width / 2) / 256); x <= Math.floor((center.x + width / 2) / 256); x++) {
      for (let y = Math.floor((center.y - height / 2) / 256); y <= Math.floor((center.y + height / 2) / 256); y++) {
        const range = 2 ** zoom;
        if (y >= 0 && y < range) tiles.push({ x: x * 256 - center.x + width / 2, y: y * 256 - center.y + height / 2,
          href: `https://tile.openstreetmap.org/${zoom}/${(x + range) % range}/${y}.png` });
      }
    }
  }
  const pointInMap = (point: GeoPoint) => {
    const pos = projected(point, size);
    return { x: width / 2 + pos.x - center.x, y: height / 2 + pos.y - center.y };
  };
  const active = selected === undefined ? undefined : pins[selected];

  return <div className="space-y-2 min-w-0">
    <div className="relative overflow-hidden rounded-lg border border-border bg-surface">
      <svg viewBox={`0 0 ${width} ${height}`} className={`block w-full ${onMove ? 'cursor-crosshair touch-none' : ''}`}
        role="img" aria-label={onMove ? 'Mapa da unidade. Arraste o marcador ou ajuste as coordenadas nos campos.' : 'Mapa de presença com perímetro e registros'}
        onPointerDown={onMove ? event => { event.currentTarget.setPointerCapture(event.pointerId); setDragging(true); } : undefined}
        onPointerCancel={onMove ? () => setDragging(false) : undefined}
        onPointerUp={onMove ? event => {
          setDragging(false);
          const svg = event.currentTarget;
          const transform = svg.getScreenCTM();
          if (!transform) return;
          const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse());
          if (p.x < 0 || p.x > width || p.y < 0 || p.y > height) return;
          const longitude = (center.x + p.x - width / 2) / size * 360 - 180;
          const latitude = Math.atan(Math.sinh(Math.PI * (1 - 2 * (center.y + p.y - height / 2) / size))) * 180 / Math.PI;
          onMove({ latitude, longitude: ((longitude + 540) % 360) - 180 });
        } : undefined}>
        <path className="stroke-border" d="M0 57.5H420M0 115H420M0 172.5H420M105 0V230M210 0V230M315 0V230" fill="none"/>
        {tiles.map(tile => <image key={tile.href} href={tile.href} x={tile.x} y={tile.y} width="256" height="256" />)}
        {centers.map((point, index) => {
          const p = pointInMap(point);
          const radius = point.radius * size / (earthCircumference * Math.max(.01, Math.cos(radians(point.latitude))));
          return <g key={index}><circle cx={p.x} cy={p.y} r={radius} className="fill-accent/15 stroke-accent" strokeWidth="2"/>
            <rect x={p.x - 5} y={p.y - 5} width="10" height="10" rx="1" className="fill-accent stroke-white" strokeWidth={dragging ? 3 : 1.5}/></g>;
        })}
        {pins.map((pin, index) => {
          const p = pointInMap(pin);
          return <circle key={index} cx={p.x} cy={p.y} r={selected === index ? 8 : 6}
            className={`${pin.kind === 'in' ? 'fill-green-600' : 'fill-amber-500'} cursor-pointer stroke-white`}
            strokeWidth="2" onClick={() => setSelected(index)}><title>{pin.label}</title></circle>;
        })}
      </svg>
      <div className="absolute right-1 top-1 flex gap-1">
        <button type="button" aria-label="Aproximar mapa" disabled={zoom === 19} onClick={() => setZoomChange(zoomChange + 1)} className="nv-button-secondary min-h-10 px-3">+</button>
        <button type="button" aria-label="Afastar mapa" disabled={zoom === 1} onClick={() => setZoomChange(zoomChange - 1)} className="nv-button-secondary min-h-10 px-3">−</button>
      </div>
      {streetMap && tilesVisible && <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer"
        className="absolute bottom-0 right-0 bg-surface px-2 text-xs text-text-secondary underline">© OpenStreetMap</a>}
    </div>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      {centers.length > 0 && <span className="font-medium text-accent">■ Unidade e perímetro</span>}
      {pins.map((pin, index) => <button key={index} type="button" aria-pressed={index === selected} onClick={() => setSelected(index)}
        className="inline-flex min-h-10 items-center gap-1.5 font-semibold text-primary hover:underline">
        <span aria-hidden="true" className={`size-2 rounded-full ${pin.kind === 'in' ? 'bg-green-600' : 'bg-amber-500'}`}/>{pin.label}</button>)}
      {streetMap && <button type="button" onClick={() => setTilesVisible(!tilesVisible)} className="min-h-10 font-semibold text-primary hover:underline">
        {tilesVisible ? 'Ocultar ruas' : 'Mostrar ruas'}
      </button>}
    </div>
    {active && <p role="status" className="text-sm text-text-secondary">{active.label} · {active.detail}</p>}
  </div>;
}
