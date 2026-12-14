import { enqueueSubmissionScreening } from '@/server/content-review/screening-queue';
import { userIdFromRequest } from '@/server/content-review/auth';
import { withUserTransaction } from '@/server/content-review/database';
import { jsonError, HttpError, requestJson } from '@/server/content-review/http';
import {
	channels,
	submissionStatuses,
	type Channel,
	type SubmissionStatus,
} from '@/server/content-review/model';

export async function GET(request: Request) {
	try {
		const userId = await userIdFromRequest(request);
		const requestedStatus = new URL(request.url).searchParams.get('status');
		if (
			requestedStatus !== null &&
			!submissionStatuses.includes(requestedStatus as SubmissionStatus)
		) {
			throw new HttpError(
				400,
				'INVALID_STATUS',
				'The requested submission status is invalid.',
			);
		}

		const submissions = await withUserTransaction(userId, async (client, user) => {
			const { rows } = await client.query(
				`SELECT s.id, s.title,
				        CASE WHEN char_length(summary.content) > 160
				             THEN substring(summary.content FROM 1 FOR 157) || '…'
				             ELSE summary.content
				        END AS description,
				        s.channel, s.status, s.created_at AS "createdAt",
				        s.updated_at AS "updatedAt",
				        CASE
				          WHEN s.status = 'IN_REVIEW' AND $2 = 'COMPLIANCE'
				            AND NOT EXISTS (
				              SELECT 1 FROM findings f
				              WHERE f.screen_result_id = latest_screen.id
				                AND f.severity IN ('ABSOLUTE', 'FIX', 'ESCALATE')
				            ) THEN true
				          WHEN s.status = 'ESCALATED' AND $2 IN ('SHARIAH', 'COMPLIANCE')
				            AND EXISTS (
				              SELECT 1 FROM findings f
				              WHERE f.screen_result_id = latest_screen.id
				                AND f.assigned_team = $2
				                AND f.severity = 'ESCALATE'
				                AND f.completed_at IS NULL
				            )
				            AND NOT EXISTS (
				              SELECT 1 FROM findings f
				              WHERE f.screen_result_id = latest_screen.id
				                AND f.severity IN ('ABSOLUTE', 'FIX')
				            ) THEN true
				          ELSE false
				        END AS "canReview"
				 FROM submissions s
			 LEFT JOIN LATERAL (
			   SELECT id FROM screen_results
			   WHERE submission_id = s.id
			   ORDER BY created_at DESC, id DESC
			   LIMIT 1
			 ) latest_screen ON true
			 LEFT JOIN LATERAL (
			   SELECT regexp_replace(s.content, '[[:space:]]+', ' ', 'g') AS content
			 ) summary ON true
			 WHERE ($1::text IS NULL OR s.status = $1)
			 ORDER BY s.created_at DESC, s.id DESC`,
				[requestedStatus, user.role],
			);
			return rows;
		});
		return Response.json({ submissions });
	} catch (error) {
		return jsonError(error);
	}
}

export async function POST(request: Request) {
	try {
		const userId = await userIdFromRequest(request);
		const body = await requestJson(request);
		if (!body || typeof body !== 'object' || Array.isArray(body)) {
			throw new HttpError(400, 'INVALID_BODY', 'Request body must be an object.');
		}
		const input = body as Record<string, unknown>;
		if (
			typeof input.title !== 'string' ||
			input.title.trim().length === 0 ||
			typeof input.content !== 'string' ||
			input.content.trim().length === 0 ||
			!channels.includes(input.channel as Channel)
		) {
			throw new HttpError(
				400,
				'INVALID_SUBMISSION',
				'Title, content, and a valid channel are required.',
			);
		}
		const title = input.title.trim();
		const content = input.content;
		const channel = input.channel as Channel;

		const submission = await withUserTransaction(userId, async (client, user) => {
			if (user.role !== 'SUBMITTER') {
				throw new HttpError(403, 'FORBIDDEN', 'Only submitters can create submissions.');
			}
			const { rows } = await client.query(
				`INSERT INTO submissions (region, created_by_user_id, title, channel, content, status)
				 VALUES ($1, $2, $3, $4, $5, 'PENDING')
				 RETURNING id, region, created_by_user_id AS "createdByUserId", title, channel,
				           content, status, created_at AS "createdAt", updated_at AS "updatedAt"`,
				[user.region, user.id, title, channel, content],
			);
			await client.query(
				`INSERT INTO status_events (submission_id, from_status, to_status, changed_by_user_id, event)
				 VALUES ($1, NULL, 'PENDING', $2, 'Submission created')`,
				[rows[0].id, user.id],
			);
			return rows[0];
		});

		await enqueueSubmissionScreening(submission.id);
		return Response.json({ submission }, { status: 201 });
	} catch (error) {
		return jsonError(error);
	}
}
