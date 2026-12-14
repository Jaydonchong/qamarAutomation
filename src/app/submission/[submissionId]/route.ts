import { isAutomationRequest } from '@/server/content-review/auth';
import { withAutomationTransaction } from '@/server/content-review/database';
import {
	beginAutomatedScreening,
	saveAutomatedReview,
} from '@/server/content-review/automation-review';
import { HttpError, jsonError, requestJson, requireUuid } from '@/server/content-review/http';

type RouteContext = { params: Promise<{ submissionId: string }> };

export async function GET(request: Request, context: RouteContext) {
	try {
		if (!isAutomationRequest(request)) {
			throw new HttpError(401, 'UNAUTHORIZED', 'A valid automation token is required.');
		}
		const { submissionId: rawSubmissionId } = await context.params;
		const submissionId = requireUuid(rawSubmissionId);
		const submission = await withAutomationTransaction(submissionId, async (client) => {
			const { rows } = await client.query(
				`SELECT id, region, title, channel, content, status
				 FROM submissions WHERE id = $1`,
				[submissionId],
			);
			return rows[0];
		});
		return Response.json(submission);
	} catch (error) {
		return jsonError(error);
	}
}

export async function PATCH(request: Request, context: RouteContext) {
	try {
		if (!isAutomationRequest(request)) {
			throw new HttpError(401, 'UNAUTHORIZED', 'A valid automation token is required.');
		}
		const { submissionId: rawSubmissionId } = await context.params;
		const submissionId = requireUuid(rawSubmissionId);
		const body = await requestJson(request);
		if (
			!body ||
			typeof body !== 'object' ||
			Array.isArray(body) ||
			Object.keys(body).length !== 1 ||
			(body as Record<string, unknown>).status !== 'SCREENING'
		) {
			throw new HttpError(400, 'INVALID_STATUS', 'Provide only status: SCREENING.');
		}
		const result = await beginAutomatedScreening(submissionId);
		return Response.json({ status: result.status }, { status: result.duplicate ? 200 : 202 });
	} catch (error) {
		return jsonError(error);
	}
}

export async function POST(request: Request, context: RouteContext) {
	try {
		if (!isAutomationRequest(request)) {
			throw new HttpError(401, 'UNAUTHORIZED', 'A valid automation token is required.');
		}
		const { submissionId: rawSubmissionId } = await context.params;
		const submissionId = requireUuid(rawSubmissionId);
		const body = await requestJson(request);
		if (
			!body ||
			typeof body !== 'object' ||
			Array.isArray(body) ||
			Object.keys(body).length !== 1 ||
			!Object.hasOwn(body, 'results')
		) {
			throw new HttpError(400, 'INVALID_BODY', 'Provide only a results array.');
		}
		const results = (body as Record<string, unknown>).results;
		const metadata = {
			automation: 'n8n',
			automationRunId: request.headers.get('x-n8n-execution-id') ?? 'not-provided',
		};
		const saved = await saveAutomatedReview(submissionId, results, metadata);
		return Response.json(saved, { status: saved.duplicate ? 200 : 202 });
	} catch (error) {
		return jsonError(error);
	}
}
