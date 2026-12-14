import type { PoolClient } from 'pg';
import { isAutomationRequest, userIdFromRequest } from '@/server/content-review/auth';
import {
	withAutomationTransaction,
	withUserTransaction,
	transitionSubmission,
} from '@/server/content-review/database';
import { HttpError, jsonError, requestJson, requireUuid } from '@/server/content-review/http';
import { channels, type Channel } from '@/server/content-review/model';
import { enqueueSubmissionScreening } from '@/server/content-review/screening-queue';

type RouteContext = { params: Promise<{ submissionId: string }> };

export async function GET(request: Request, context: RouteContext) {
	try {
		const { submissionId: rawSubmissionId } = await context.params;
		const submissionId = requireUuid(rawSubmissionId);
		const loadSubmission = async (client: PoolClient) => {
			const result = await client.query(
				`SELECT id, region, created_by_user_id AS "createdByUserId", title, channel,
				        content, status, created_at AS "createdAt", updated_at AS "updatedAt"
				 FROM submissions WHERE id = $1`,
				[submissionId],
			);
			if (!result.rows[0]) {
				throw new HttpError(404, 'NOT_FOUND', 'Submission not found.');
			}
			const screenResult = await client.query(
				`SELECT id, submission_id AS "submissionId", result, metadata,
				        created_at AS "createdAt", updated_at AS "updatedAt"
				 FROM screen_results WHERE submission_id = $1 ORDER BY created_at DESC LIMIT 1`,
				[submissionId],
			);
			let screening = null;
			if (screenResult.rows[0]) {
				const findings = await client.query(
					`SELECT id, screen_result_id AS "screenResultId", rule_id AS "ruleId", evidence,
					        severity, assigned_team AS "assignedTeam", rule_snapshot AS "ruleSnapshot",
					        completed_at AS "completedAt", completed_by_user_id AS "completedByUserId"
					 FROM findings WHERE screen_result_id = $1 ORDER BY id`,
					[screenResult.rows[0].id],
				);
				screening = { ...screenResult.rows[0], findings: findings.rows };
			}
			const events = await client.query(
				`SELECT e.id, e.created_at AS timestamp, e.event,
				        CASE WHEN e.changed_by_user_id IS NULL THEN 'Automated'
				             ELSE coalesce(u.username, 'Unknown user')
				        END AS actor
				 FROM status_events e
				 LEFT JOIN users u ON u.id = e.changed_by_user_id
				 WHERE e.submission_id = $1
				 ORDER BY e.created_at, e.id`,
				[submissionId],
			);
			return { ...result.rows[0], screenResult: screening, statusHistory: events.rows };
		};
		const submission = isAutomationRequest(request)
			? await withAutomationTransaction(submissionId, loadSubmission)
			: await withUserTransaction(await userIdFromRequest(request), loadSubmission);
		return Response.json({ submission });
	} catch (error) {
		return jsonError(error);
	}
}

export async function PATCH(request: Request, context: RouteContext) {
	try {
		const userId = await userIdFromRequest(request);
		const { submissionId: rawSubmissionId } = await context.params;
		const submissionId = requireUuid(rawSubmissionId);
		const body = await requestJson(request);
		if (!body || typeof body !== 'object' || Array.isArray(body)) {
			throw new HttpError(400, 'INVALID_BODY', 'Request body must be an object.');
		}
		const input = body as Record<string, unknown>;
		let shouldEnqueueScreening = false;
		const submission = await withUserTransaction(userId, async (client, user) => {
			const currentResult = await client.query(
				`SELECT id, region, created_by_user_id AS "createdByUserId", title, channel,
				        content, status, created_at AS "createdAt", updated_at AS "updatedAt"
				 FROM submissions WHERE id = $1 FOR UPDATE`,
				[submissionId],
			);
			const current = currentResult.rows[0];
			if (!current) {
				throw new HttpError(404, 'NOT_FOUND', 'Submission not found.');
			}

			if (user.role === 'SUBMITTER') {
				if (!['PENDING', 'FAILED', 'CHANGES_REQUESTED'].includes(current.status)) {
					throw new HttpError(
						409,
						'INVALID_STATE',
						'This submission cannot be edited in its current state.',
					);
				}
				const title = input.title ?? undefined;
				const content = input.content ?? undefined;
				const channel = input.channel ?? undefined;
				if (
					(title !== undefined && typeof title !== 'string') ||
					(content !== undefined && typeof content !== 'string') ||
					(channel !== undefined && !channels.includes(channel as Channel)) ||
					(title === undefined && content === undefined && channel === undefined)
				) {
					throw new HttpError(
						400,
						'INVALID_PATCH',
						'Provide a valid title, content, or channel.',
					);
				}
				const isTitleChanged = title !== undefined && title !== current.title;
				const isContentChanged = content !== undefined && content !== current.content;
				const isChannelChanged = channel !== undefined && channel !== current.channel;
				const hasChanges = isTitleChanged || isContentChanged || isChannelChanged;
				if (!hasChanges) {
					return current;
				}
				const updated = await client.query(
					`UPDATE submissions
					 SET title = coalesce($2, title), content = coalesce($3, content),
					     channel = coalesce($4, channel), status = 'PENDING', updated_at = now()
					 WHERE id = $1
					 RETURNING id, region, created_by_user_id AS "createdByUserId", title, channel,
					           content, status, created_at AS "createdAt", updated_at AS "updatedAt"`,
					[submissionId, title ?? null, content ?? null, channel ?? null],
				);
				if (current.status !== 'PENDING') {
					await transitionSubmission(
						client,
						submissionId,
						current.status,
						'PENDING',
						user.id,
						'Submission edited',
					);
				} else {
					await client.query(
						`INSERT INTO status_events (submission_id, from_status, to_status, changed_by_user_id, event)
						 VALUES ($1, 'PENDING', 'PENDING', $2, 'Submission edited')`,
						[submissionId, user.id],
					);
				}
				shouldEnqueueScreening = true;
				return updated.rows[0];
			}

			if (!['SHARIAH', 'COMPLIANCE'].includes(user.role)) {
				throw new HttpError(403, 'FORBIDDEN', 'This role cannot review submissions.');
			}
			if (!['APPROVED', 'REJECTED'].includes(String(input.reviewResult))) {
				throw new HttpError(
					400,
					'INVALID_REVIEW',
					'reviewResult must be APPROVED or REJECTED.',
				);
			}
			if (!['IN_REVIEW', 'ESCALATED'].includes(current.status)) {
				throw new HttpError(
					409,
					'INVALID_STATE',
					'Findings must be processed before reviewer action.',
				);
			}
			const latest = await client.query(
				`SELECT id FROM screen_results WHERE submission_id = $1 ORDER BY created_at DESC LIMIT 1`,
				[submissionId],
			);
			if (!latest.rows[0]) {
				throw new HttpError(
					409,
					'SCREENING_REQUIRED',
					'The submission has no completed screening.',
				);
			}
			const counts = await client.query(
				`SELECT count(*) FILTER (WHERE severity = 'ABSOLUTE') AS absolute_count,
				        count(*) FILTER (WHERE severity = 'FIX') AS fix_count,
				        count(*) FILTER (WHERE severity = 'ESCALATE') AS escalation_count,
				        count(*) FILTER (WHERE severity = 'ESCALATE' AND assigned_team = $2) AS assigned_escalation_count,
				        count(*) FILTER (WHERE severity = 'ESCALATE' AND assigned_team = $2 AND completed_at IS NULL) AS pending_assigned_escalation_count
				 FROM findings WHERE screen_result_id = $1`,
				[latest.rows[0].id, user.role],
			);
			if (Number(counts.rows[0].absolute_count) > 0) {
				throw new HttpError(
					409,
					'ABSOLUTE_FINDING',
					'An absolute finding cannot be approved.',
				);
			}
			if (Number(counts.rows[0].fix_count) > 0) {
				throw new HttpError(
					409,
					'CHANGES_REQUIRED',
					'The submitter must update the content before review.',
				);
			}
			if (
				Number(counts.rows[0].escalation_count) > 0 &&
				Number(counts.rows[0].assigned_escalation_count) === 0
			) {
				throw new HttpError(
					403,
					'FORBIDDEN',
					'This reviewer team has no assigned findings.',
				);
			}
			if (
				Number(counts.rows[0].escalation_count) > 0 &&
				Number(counts.rows[0].pending_assigned_escalation_count) === 0
			) {
				throw new HttpError(
					409,
					'NO_PENDING_FINDINGS',
					'All findings assigned to this reviewer team have already been reviewed.',
				);
			}
			if (Number(counts.rows[0].escalation_count) === 0 && user.role !== 'COMPLIANCE') {
				throw new HttpError(
					403,
					'FORBIDDEN',
					'Compliance owns final sign-off when no escalation is assigned.',
				);
			}

			await client.query(
				`UPDATE findings SET completed_at = now(), completed_by_user_id = $2
				 WHERE screen_result_id = $1 AND severity = 'ESCALATE' AND assigned_team = $3
				   AND completed_at IS NULL`,
				[latest.rows[0].id, user.id, user.role],
			);
			if (input.reviewResult === 'REJECTED') {
				await transitionSubmission(
					client,
					submissionId,
					current.status,
					'REJECTED',
					user.id,
					`${user.role} rejected submission`,
				);
			} else {
				const pending = await client.query(
					`SELECT count(*) AS count FROM findings
					 WHERE screen_result_id = $1 AND severity = 'ESCALATE' AND completed_at IS NULL`,
					[latest.rows[0].id],
				);
				if (Number(pending.rows[0].count) === 0) {
					await transitionSubmission(
						client,
						submissionId,
						current.status,
						'PASSED',
						user.id,
						`${user.role} approved submission`,
					);
				} else {
					await client.query(
						`INSERT INTO status_events (submission_id, from_status, to_status, changed_by_user_id, event)
						 VALUES ($1, $2, $2, $3, $4)`,
						[
							submissionId,
							current.status,
							user.id,
							`${user.role} approved assigned findings`,
						],
					);
				}
			}
			await client.query('UPDATE screen_results SET updated_at = now() WHERE id = $1', [
				latest.rows[0].id,
			]);
			const updated = await client.query(
				`SELECT id, region, created_by_user_id AS "createdByUserId", title, channel,
				        content, status, created_at AS "createdAt", updated_at AS "updatedAt"
				 FROM submissions WHERE id = $1`,
				[submissionId],
			);
			return updated.rows[0];
		});
		if (shouldEnqueueScreening) {
			try {
				await enqueueSubmissionScreening(submissionId);
			} catch (error) {
				if (error instanceof HttpError) {
					throw error;
				}
				throw new HttpError(
					503,
					'SCREENING_QUEUE_UNAVAILABLE',
					'Submission was saved, but screening could not be queued.',
				);
			}
		}
		return Response.json({ submission });
	} catch (error) {
		return jsonError(error);
	}
}
