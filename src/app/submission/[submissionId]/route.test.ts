import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, PATCH, POST } from './route';

const mocks = vi.hoisted(() => ({
	isAutomationRequest: vi.fn(),
	withAutomationTransaction: vi.fn(),
	beginAutomatedScreening: vi.fn(),
	saveAutomatedReview: vi.fn(),
}));

vi.mock('@/server/content-review/auth', () => ({ isAutomationRequest: mocks.isAutomationRequest }));
vi.mock('@/server/content-review/database', () => ({
	withAutomationTransaction: mocks.withAutomationTransaction,
}));
vi.mock('@/server/content-review/automation-review', () => ({
	beginAutomatedScreening: mocks.beginAutomatedScreening,
	saveAutomatedReview: mocks.saveAutomatedReview,
}));

const submissionId = '00000000-0000-4000-8000-000000000001';
const context = { params: Promise.resolve({ submissionId }) };

describe('n8n submission routes', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.isAutomationRequest.mockImplementation(
			(request: Request) => request.headers.get('authorization') === 'Bearer test-token',
		);
		mocks.withAutomationTransaction.mockImplementation(async (_id, callback) =>
			callback({
				query: vi.fn().mockResolvedValue({
					rows: [
						{
							id: submissionId,
							region: 'UK',
							title: 'Example',
							channel: 'EMAIL',
							content: 'Content',
							status: 'PENDING',
						},
					],
				}),
			} as never),
		);
	});

	it('returns the fetched submission fields at the top level', async () => {
		const response = await GET(
			new Request(`https://backend.test/submission/${submissionId}`, {
				headers: { authorization: 'Bearer test-token' },
			}),
			context,
		);
		const body = await response.json();
		expect(body).toMatchObject({ id: submissionId, region: 'UK', status: 'PENDING' });
		expect(body.submission).toBeUndefined();
	});

	it('rejects missing automation authentication', async () => {
		const response = await GET(
			new Request(`https://backend.test/submission/${submissionId}`),
			context,
		);
		expect(response.status).toBe(401);
		expect(mocks.withAutomationTransaction).not.toHaveBeenCalled();
	});

	it('accepts only the SCREENING status transition and is safe on duplicate updates', async () => {
		mocks.beginAutomatedScreening.mockResolvedValue({ status: 'SCREENING', duplicate: true });
		const response = await PATCH(
			new Request(`https://backend.test/submission/${submissionId}`, {
				method: 'PATCH',
				headers: { authorization: 'Bearer test-token', 'content-type': 'application/json' },
				body: JSON.stringify({ status: 'SCREENING' }),
			}),
			context,
		);
		expect(response.status).toBe(200);
		expect(mocks.beginAutomatedScreening).toHaveBeenCalledWith(submissionId);

		const invalid = await PATCH(
			new Request(`https://backend.test/submission/${submissionId}`, {
				method: 'PATCH',
				headers: { authorization: 'Bearer test-token', 'content-type': 'application/json' },
				body: JSON.stringify({ status: 'PASSED' }),
			}),
			context,
		);
		expect(invalid.status).toBe(400);
	});

	it('accepts the findings request shape and returns duplicate results safely', async () => {
		mocks.saveAutomatedReview.mockResolvedValue({
			duplicate: true,
			screenResult: { id: 'screen-1' },
		});
		const response = await POST(
			new Request(`https://backend.test/submission/${submissionId}/review`, {
				method: 'POST',
				headers: { authorization: 'Bearer test-token', 'content-type': 'application/json' },
				body: JSON.stringify({
					results: [{ ruleId: 'S1', evidence: 'fixed APR', severity: 'ABSOLUTE' }],
				}),
			}),
			context,
		);
		expect(response.status).toBe(200);
		expect(mocks.saveAutomatedReview).toHaveBeenCalledWith(
			submissionId,
			[{ ruleId: 'S1', evidence: 'fixed APR', severity: 'ABSOLUTE' }],
			{ automation: 'n8n', automationRunId: 'not-provided' },
		);
	});
});
