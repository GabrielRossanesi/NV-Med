import { readBoundedBody } from '@/lib/documentAccess';
import { parseDoctorAddress } from '@/lib/doctorAddress';
import { createClient } from '@/lib/supabase/server';

const response = (body: unknown, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function POST(request: Request) {
  if (request.headers.get('origin') !== new URL(request.url).origin) return response({ error: 'Origem inválida.' }, 403);
  const client = await createClient();
  if (!client) return response({ error: 'Consulta de endereço indisponível.' }, 503);
  const bytes = await readBoundedBody(request, 4_096).catch(() => null);
  if (!bytes) return response({ error: 'Confira o endereço da unidade.' }, 400);
  let payload: { unit?: unknown; address?: unknown } | null;
  try { payload = JSON.parse(new TextDecoder().decode(bytes)); }
  catch { return response({ error: 'Confira o endereço da unidade.' }, 400); }
  const { unit, address } = payload || {};
  if (typeof unit !== 'string' || !unit || unit.length > 100 || typeof address !== 'string' || address.length > 500) {
    return response({ error: 'Confira o endereço da unidade.' }, 400);
  }
  const access = await client.rpc('nv_can_geocode_unit', { target: unit });
  if (access.error || access.data !== true) return response({ error: 'Unidade indisponível.' }, 403);
  const fields = parseDoctorAddress(address);
  if (!fields?.street || !fields.number || !fields.city || !fields.state) {
    return response({ error: 'Informe o logradouro, número, cidade e UF da unidade.' }, 400);
  }
  if (process.env.NVMED_UNIT_GEOCODER !== 'photon-demo') {
    return response({ error: 'Busca de endereço indisponível. Informe as coordenadas manualmente.' }, 503);
  }
  const search = new URL('https://photon.komoot.io/api/');
  search.searchParams.set('q', [fields.street, fields.number, fields.district, fields.city, fields.state, fields.cep, 'Brasil'].filter(Boolean).join(', '));
  search.searchParams.set('limit', '5');
  try {
    const upstream = await fetch(search, {
      headers: { 'User-Agent': 'NV Med (+https://med.nvcore.com.br)' },
      next: { revalidate: 604_800 },
      signal: AbortSignal.timeout(5_000),
      redirect: 'error',
    });
    if (!upstream.ok) throw new Error('Provider unavailable');
    const result = await upstream.json() as { features?: { geometry?: { coordinates?: number[] }; properties?: Record<string, string> }[] };
    const candidates = (result.features || []).flatMap(feature => {
      const [longitude, latitude] = feature.geometry?.coordinates || [];
      const properties = feature.properties;
      if (properties?.countrycode !== 'BR' || !Number.isFinite(latitude) || !Number.isFinite(longitude)
        || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return [];
      return [{ latitude, longitude, numberMatches: properties.housenumber === fields.number }];
    });
    const match = candidates.find(item => item.numberMatches) || candidates[0];
    return match ? response(match) : response({ error: 'Endereço não localizado. Você pode informar as coordenadas.' }, 404);
  } catch {
    return response({ error: 'Busca de endereço indisponível. Tente mais tarde ou informe as coordenadas.' }, 503);
  }
}
