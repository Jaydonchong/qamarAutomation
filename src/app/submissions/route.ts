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

		const submissions = await withUserTransaction(userId, async (client) => {
			const { rows } = await client.query(
				`SELECT id, title, channel, status, created_at AS "createdAt", updated_at AS "updatedAt"
				 FROM submissions
			 WHERE ($1::text IS NULL OR status = $1)
			 ORDER BY created_at DESC, id DESC`,
				[requestedStatus],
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
		submission.status = 'SCREENING';
		return Response.json({ submission }, { status: 201 });
	} catch (error) {
		return jsonError(error);
	}
}
