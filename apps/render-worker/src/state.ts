/**
 * The RenderJob state machine (pure).
 *
 * ```
 *            POST /jobs
 *                │
 *                ▼
 *            queued ──alarm: container.start──▶ starting ──/health ok, POST /render 202──▶ rendering
 *                                                 ▲  │                                       │
 *                         container exit, 1 retry │  │ no /health in START_TIMEOUT_S         │ /render/:id succeeded
 *                         (starting, rendering,   │  ▼                                       ▼
 *                          uploading)             └─ failed ◀── render error, timeout ── uploading ──R2 put──▶ done
 *
 *   queued | starting | rendering | uploading ──DELETE /jobs/:id──▶ cancelled
 *   done | failed | cancelled ──OUTPUT_TTL_S──▶ expired ──TOMBSTONE_TTL_S──▶ (record deleted; the jobId is free again)
 * ```
 *
 * `failed` is reachable from every active state (`timeout` from all of them).
 */

/** Every status a job can have. */
export type JobStatus = 'queued' | 'starting' | 'rendering' | 'uploading' | 'done' | 'failed' | 'cancelled' | 'expired';

/** Statuses in which the container is (or is about to be) working. */
export const ACTIVE_STATUSES = ['queued', 'starting', 'rendering', 'uploading'] as const satisfies readonly JobStatus[];

/** Statuses after which nothing runs. */
export const FINAL_STATUSES = ['done', 'failed', 'cancelled', 'expired'] as const satisfies readonly JobStatus[];

/** Allowed transitions: from → to. */
export const TRANSITIONS: Readonly<Record<JobStatus, readonly JobStatus[]>> = {
	queued: ['starting', 'failed', 'cancelled'],
	starting: ['starting', 'rendering', 'failed', 'cancelled'],
	rendering: ['starting', 'uploading', 'failed', 'cancelled'],
	uploading: ['starting', 'done', 'failed', 'cancelled'],
	done: ['expired'],
	failed: ['expired'],
	cancelled: ['expired'],
	expired: []
};

/** Whether `status` is one of {@link ACTIVE_STATUSES}. */
export function isActive(status: JobStatus): boolean {
	return (ACTIVE_STATUSES as readonly JobStatus[]).includes(status);
}

/** Whether `from → to` is allowed. */
export function canTransition(from: JobStatus, to: JobStatus): boolean {
	return TRANSITIONS[from].includes(to);
}
