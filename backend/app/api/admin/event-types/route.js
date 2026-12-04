import { route, json, readJson, clientIp, forbidden } from '@/lib/http';
import { requireUser } from '@/lib/auth';
import { eventTypesUpdateSchema } from '@/lib/validation';
import { exec, query } from '@/lib/db';
import { audit } from '@/lib/audit';

/** RG-02 / RG-14 — Référentiel des types d'événements et délais minimaux (géré par le Rectorat N3) */
export const GET = route(async () => {
  await requireUser();
  const types = await query('SELECT code, label_fr, label_en, label_ar, scope, min_lead_days, is_active FROM event_types ORDER BY position, code');
  return json({ types: types.map((t) => ({ ...t, is_active: !!t.is_active })) });
});

export const PUT = route(async (request) => {
  const user = await requireUser();
  if (user.role !== 'N3') throw forbidden('Seul le Rectorat (N3) gère la liste des types et les délais minimaux.');
  const { types } = eventTypesUpdateSchema.parse(await readJson(request, 8192));
  for (const t of types) {
    await exec('UPDATE event_types SET min_lead_days = ?, is_active = ? WHERE code = ?', [t.min_lead_days, t.is_active ? 1 : 0, t.code]);
  }
  await audit({ actorId: user.id, action: 'admin.event_types_updated', targetType: 'system', targetId: null, details: { count: types.length }, ip: clientIp(request) });
  const fresh = await query('SELECT code, label_fr, label_en, label_ar, scope, min_lead_days, is_active FROM event_types ORDER BY position, code');
  return json({ types: fresh.map((t) => ({ ...t, is_active: !!t.is_active })) });
});
