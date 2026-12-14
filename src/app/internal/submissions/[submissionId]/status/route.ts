import { isAutomationRequest } from '@/server/content-review/auth';
import { withAutomationTransaction, transitionSubmission } from '@/server/content-review/database';
import { HttpError, jsonError, requestJson, requireUuid } from '@/server/content-review/http';
import type { SubmissionStatus } from '@/server/content-review/model';

type RouteContext = { params: Promise<{ submissionId: string }> };

export async function POST(request: Request, context: RouteContext) {
	try {
		if (!isAutomationRequest(request)) {
			throw new HttpError(401, 'UNAUTHORIZED', 'A valid automation token is required.');
		}
		const { submissionId: rawSubmissionId } = await context.params;
		const submissionId = requireUuid(rawSubmissionId);
		const body = await requestJson(request);
		if (!body || typeof body !== 'object' || Array.isArray(body)) {
			throw new HttpError(400, 'INVALID_BODY', 'Request body must be an object.');
		}
		if ((body as Record<string, unknown>).status !== 'SCREENING') {
			throw new HttpError(400, 'INVALID_STATUS', 'The workflow can set status to SCREENING.');
		}

		const status = await withAutomationTransaction(submissionId, async (client) => {
			const { rows } = await client.query<{ status: SubmissionStatus }>(
				'SELECT status FROM submissions WHERE id = $1 FOR UPDATE',
				[submissionId],
			);
			const currentStatus = rows[0].status;
			if (currentStatus === 'SCREENING') {
				return currentStatus;
			}
			if (!['PENDING', 'FAILED', 'CHANGES_REQUESTED'].includes(currentStatus)) {
				throw new HttpError(
					409,
					'INVALID_STATE',
					'This submission cannot enter screening from its current state.',
				);
			}
			await transitionSubmission(
				client,
				submissionId,
				currentStatus,
				'SCREENING',
				null,
				'External workflow started screening',
			);
			return 'SCREENING';
		});
		return Response.json({ submissionId, status });
	} catch (error) {
		return jsonError(error);
	}
}
