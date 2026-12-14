import { isAutomationRequest } from '@/server/content-review/auth';
import { saveAutomatedReview } from '@/server/content-review/automation-review';
import { HttpError, jsonError, requestJson, requireUuid } from '@/server/content-review/http';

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
		const input = body as Record<string, unknown>;
		const result = input.result;
		if (
			(result !== 'COMPLETED' && result !== 'FAILED') ||
			typeof input.metadata !== 'object' ||
			input.metadata === null ||
			Array.isArray(input.metadata)
		) {
			throw new HttpError(
				400,
				'INVALID_SCREEN_RESULT',
				'Provide a valid result and metadata object.',
			);
		}
		const metadata = input.metadata as Record<string, unknown>;
		if (
			typeof metadata.automation !== 'string' ||
			typeof metadata.automationRunId !== 'string'
		) {
			throw new HttpError(
				400,
				'INVALID_METADATA',
				'metadata requires automation and automationRunId.',
			);
		}
		if (
			result === 'FAILED' &&
			input.findings !== undefined &&
			(!Array.isArray(input.findings) || input.findings.length > 0)
		) {
			throw new HttpError(
				400,
				'INVALID_FINDINGS',
				'A failed screening cannot include findings.',
			);
		}
		if (result === 'COMPLETED' && !Array.isArray(input.findings)) {
			throw new HttpError(400, 'INVALID_FINDINGS', 'findings must be an array.');
		}
		const saved = await saveAutomatedReview(
			submissionId,
			input.findings ?? [],
			metadata as Record<string, unknown> & {
				automation: string;
				automationRunId: string;
			},
			result,
		);
		return Response.json(saved, { status: saved.duplicate ? 200 : 202 });
	} catch (error) {
		return jsonError(error);
	}
}
