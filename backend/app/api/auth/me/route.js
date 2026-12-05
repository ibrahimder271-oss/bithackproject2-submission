import { route, json } from '@/lib/http';
import { currentUser } from '@/lib/auth';
import { ROLE_LABELS, canCreateEvent } from '@/lib/rbac';
import { one } from '@/lib/db';
import { config } from '@/lib/config';

export const GET = route(async () => {
  const user = await currentUser();
  if (!user) return json({ user: null });
  const flags = await one(
    `SELECT (SELECT COUNT(*) FROM committee_members WHERE user_id = ?) AS committees,
            (SELECT COUNT(*) FROM committee_members WHERE user_id = ? AND role = 'chair') AS chairs,
            (SELECT COUNT(*) FROM committee_members WHERE user_id = ? AND committee = 'organization' AND role IN ('logistics','volunteer','org_chair')) AS org_logistics,
            (SELECT COUNT(*) FROM review_assignments WHERE reviewer_id = ? AND status <> 'coi_declined') AS reviews,
            (SELECT COUNT(*) FROM submissions WHERE submitter_id = ?) AS submissions,
            (SELECT COUNT(*) FROM event_collaborators WHERE user_id = ?) AS collaborations,
            (SELECT COUNT(*) FROM event_collaborators WHERE user_id = ? AND can_logistics = 1) AS collab_logistics,
            (SELECT COUNT(*) FROM notifications WHERE user_id = ? AND read_at IS NULL) AS unread`,
    [user.id, user.id, user.id, user.id, user.id, user.id, user.id, user.id],
  );
  return json({
    user: {
      id: user.id, email: user.email, full_name: user.full_name, role: user.role,
      role_label: ROLE_LABELS[user.role], institution: user.institution, entity_id: user.entity_id,
      can_create_event: canCreateEvent(user),
      is_validator: ['N1', 'N2', 'N3', 'N4'].includes(user.role),
      is_logistics: user.role === 'A3' || Number(flags.org_logistics) > 0 || Number(flags.collab_logistics) > 0,
      committees: Number(flags.committees), chairs: Number(flags.chairs),
      reviews: Number(flags.reviews), submissions: Number(flags.submissions),
      collaborations: Number(flags.collaborations), unread: Number(flags.unread),
    },
    demo_mode: config().demoMode,
  });
});
