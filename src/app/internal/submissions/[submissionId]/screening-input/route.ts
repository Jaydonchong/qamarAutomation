import { isAutomationRequest } from '@/server/content-review/auth';
import { withAutomationTransaction } from '@/server/content-review/database';
import { HttpError, jsonError, requireUuid } from '@/server/content-review/http';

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
				`SELECT id, region, title, channel, content, status,
				        created_at AS "createdAt", updated_at AS "updatedAt"
				 FROM submissions WHERE id = $1`,
				[submissionId],
			);
			return rows[0];
		});
		return Response.json({ submission });
	} catch (error) {
		return jsonError(error);
	}
}
