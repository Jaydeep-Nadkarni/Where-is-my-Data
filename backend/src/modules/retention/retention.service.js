// Retention schedules: a subject's data expires at due_at. A run (manual, or later a BullMQ job) does, per schedule:
//   legal hold                         → blocked (nothing erased)
//   within notice window, not notified → simulated advance notice recorded; erasure waits for a later run
//   due, and notice sent (or none due) → retention erasure request created and executed through the erasure workflow
// as_of lets a non-production server simulate a future date for demonstrations; the run records that it was simulated.
import { withTenant } from '../../db/context.js';
import { getOrCreateSubject } from '../subjects/subjects.js';
import { AppError, conflict, notFound } from '../../utils/errors.js';

const DAY = 86_400_000;

export function createRetentionService({ pool, audit, erasure, lineage, allowSimulatedTime, now = () => new Date() }) {
  const actorOf = (ctx) => (ctx.user ? { type: 'user', id: ctx.user.id } : { type: 'system', id: 'retention' });

  async function createSchedule(ctx, { subject_ref: subjectRef, reason, due_at: dueAt, notice_days: noticeDays }) {
    const tenantId = ctx.tenant.id;
    await withTenant(pool, tenantId, async (c) => { if (!(await lineage.integrationFor(c, tenantId))) throw new AppError(409, 'integration_not_registered', 'Register the seed app integration first'); });
    if (!lineage.adapter().resolveIdentity(subjectRef)) throw notFound('Subject not found in the seed app');
    return withTenant(pool, tenantId, async (c) => {
      const subject = await getOrCreateSubject(c, tenantId, subjectRef);
      if (subject.erased_at) throw conflict('Subject has already been erased');
      let row;
      try {
        row = (await c.query(
          `INSERT INTO retention_schedules (tenant_id, subject_id, reason, due_at, notice_days, created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
          [tenantId, subject.id, reason, dueAt, noticeDays, ctx.user.id],
        )).rows[0];
      } catch (err) {
        if (err.code === '23505') throw conflict('This subject already has an active retention schedule');
        throw err;
      }
      await audit.append(c, { tenantId, actor: actorOf(ctx), action: 'retention.scheduled', target: { type: 'retention_schedule', id: row.id },
        details: { subject_id: subject.id, due_at: new Date(dueAt).toISOString(), notice_days: noticeDays } });
      return { ...row, external_ref: subjectRef };
    });
  }

  const list = (tenantId) => withTenant(pool, tenantId, async (c) => (await c.query(
    `SELECT r.id, s.external_ref, r.reason, r.due_at, r.notice_days, r.status, r.notice_sent_at, r.erasure_request_id, r.created_at, r.updated_at
     FROM retention_schedules r JOIN data_subjects s ON s.id = r.subject_id WHERE r.tenant_id = $1 ORDER BY r.due_at`, [tenantId],
  )).rows);

  async function cancel(ctx, id) {
    const tenantId = ctx.tenant.id;
    return withTenant(pool, tenantId, async (c) => {
      const row = (await c.query(
        "UPDATE retention_schedules SET status = 'cancelled' WHERE tenant_id = $1 AND id = $2 AND status IN ('scheduled','notified','blocked') RETURNING *", [tenantId, id],
      )).rows[0];
      if (!row) throw notFound('No active retention schedule with this id');
      await audit.append(c, { tenantId, actor: actorOf(ctx), action: 'retention.cancelled', target: { type: 'retention_schedule', id }, details: {} });
      return row;
    });
  }

  async function run(ctx, { as_of: asOfInput } = {}) {
    const tenantId = ctx.tenant.id;
    if (asOfInput && !allowSimulatedTime) throw new AppError(403, 'simulation_disabled', 'as_of is only accepted on non-production servers');
    const asOf = asOfInput ? new Date(asOfInput) : now();
    const simulated = Boolean(asOfInput);
    const due = await withTenant(pool, tenantId, async (c) => (await c.query(
      `SELECT r.*, s.external_ref, s.legal_hold FROM retention_schedules r JOIN data_subjects s ON s.id = r.subject_id
       WHERE r.tenant_id = $1 AND r.status IN ('scheduled','notified') ORDER BY r.due_at`, [tenantId],
    )).rows);

    const results = [];
    for (const s of due) {
      const noticeFrom = new Date(new Date(s.due_at).getTime() - s.notice_days * DAY);
      if (s.legal_hold) {
        await transition(ctx, s, 'blocked', { reason: 'legal_hold', simulated });
        results.push({ schedule_id: s.id, subject_ref: s.external_ref, action: 'blocked_legal_hold' });
      } else if (s.status === 'scheduled' && s.notice_days > 0 && asOf >= noticeFrom) {
        await withTenant(pool, tenantId, async (c) => {
          await c.query("UPDATE retention_schedules SET status = 'notified', notice_sent_at = $2 WHERE id = $1", [s.id, asOf]);
          await c.query("INSERT INTO notifications (tenant_id, subject_id, kind, body) VALUES ($1,$2,'retention_advance_notice',$3)",
            [tenantId, s.subject_id, `Your personal data held by this organisation is scheduled for deletion on ${new Date(s.due_at).toISOString().slice(0, 10)}.`]);
          await audit.append(c, { tenantId, actor: actorOf(ctx), action: 'retention.notice_sent', target: { type: 'retention_schedule', id: s.id },
            details: { channel: 'simulated', due_at: new Date(s.due_at).toISOString(), simulated } });
        });
        results.push({ schedule_id: s.id, subject_ref: s.external_ref, action: 'advance_notice_recorded', channel: 'simulated' });
      } else if (asOf >= new Date(s.due_at) && (s.status === 'notified' || s.notice_days === 0)) {
        results.push({ schedule_id: s.id, subject_ref: s.external_ref, ...(await expire(ctx, s, simulated)) });
      } else {
        results.push({ schedule_id: s.id, subject_ref: s.external_ref, action: 'not_due' });
      }
    }
    return { as_of: asOf.toISOString(), simulated, processed: results.length, results };
  }

  async function transition(ctx, s, status, details) {
    await withTenant(pool, ctx.tenant.id, async (c) => {
      await c.query('UPDATE retention_schedules SET status = $2 WHERE id = $1', [s.id, status]);
      await audit.append(c, { tenantId: ctx.tenant.id, actor: actorOf(ctx), action: `retention.${status}`, target: { type: 'retention_schedule', id: s.id }, details });
    });
  }

  // Retention erasure is system-initiated: the subject is identified by the schedule, not by a request from them.
  async function expire(ctx, s, simulated) {
    const sys = { ...ctx, user: null, system: 'retention' };
    let req;
    try {
      req = await erasure.create(sys, { subject_ref: s.external_ref, kind: 'retention' });
    } catch (err) {
      if (err.status === 409) return { action: 'skipped', reason: err.code === 'conflict' ? err.message : err.code };
      throw err;
    }
    await withTenant(pool, ctx.tenant.id, async (c) => {
      await c.query("UPDATE retention_schedules SET status = 'erasure_requested', erasure_request_id = $2 WHERE id = $1", [s.id, req.id]);
      await audit.append(c, { tenantId: ctx.tenant.id, actor: actorOf(ctx), action: 'retention.expired', target: { type: 'retention_schedule', id: s.id },
        details: { erasure_request_id: req.id, simulated } });
    });
    await erasure.verifyIdentity(sys, req.id, { method: 'retention_schedule', note: 'system-initiated retention expiry' });
    const planned = await erasure.plan(sys, req.id);
    if (planned.status === 'blocked') return { action: 'erasure_blocked', erasure_request_id: req.id, reason: planned.blocked_reason };
    const done = await erasure.execute(sys, req.id);
    return { action: 'erased', erasure_request_id: req.id, erasure_status: done.status };
  }

  return { createSchedule, list, cancel, run };
}
