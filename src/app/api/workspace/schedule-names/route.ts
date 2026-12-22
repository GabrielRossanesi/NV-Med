import type { NextRequest } from 'next/server';
import { readBoundedBody } from '@/lib/documentAccess';
import { defaultViewNames, parseViewNames, viewKeys } from '@/lib/scheduleLabels';
import { getAuthorizedUser } from '@/lib/supabase/authorizedUser';
import { createClient } from '@/lib/supabase/server';

export async function PATCH(request: NextRequest) {
  if (request.headers.get('origin') !== request.nextUrl.origin) return new Response(null, { status: 403 });
  const bytes = await readBoundedBody(request, 8192);
  if (!bytes) return new Response(null, { status: 413 });
  const body = await new Response(bytes).json().catch(() => null);
  const names = parseViewNames(body?.names);
  const expected = parseViewNames(body?.expected);
  const org = body?.org;
  if (!names || !expected || typeof org !== 'string' || !org || org.length > 150) return new Response(null, { status: 400 });

  const client = await createClient();
  if (!client) return new Response(null, { status: 503 });
  const user = await getAuthorizedUser(client);
  if (!user) return new Response(null, { status: 401 });
  const [account, permission] = await Promise.all([
    client.from('user_accounts').select('type,organization_id,status').eq('auth_user_id', user.id).single(),
    client.rpc('nv_can_action', { org, module: 'configuracoes', action: 'edit' }),
  ]);
  if (account.data?.type !== 'tenant_user' || account.data.status !== 'active' ||
      account.data.organization_id !== org || permission.data !== true) return new Response(null, { status: 403 });

  // Merge only this preference under the user's RLS, with a revision check on the whole JSON document.
  const { data: company } = await client.from('organizations').select('settings,updated_at').eq('id', org).single();
  if (!company?.updated_at || !company.settings) return new Response(null, { status: 409 });
  const current = parseViewNames(company.settings.scheduleViewNames) ?? defaultViewNames;
  if (viewKeys.some(key => current[key] !== expected[key])) return new Response(null, { status: 409 });
  const { data, error } = await client.from('organizations')
    .update({ settings: { ...company.settings, scheduleViewNames: names } })
    .eq('id', org).eq('updated_at', company.updated_at).select('id').maybeSingle();
  if (error) return new Response(null, { status: error.code === '42501' ? 403 : 500 });
  return new Response(null, { status: data ? 204 : 409 });
}
