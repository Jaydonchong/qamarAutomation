import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoolClient } from 'pg';
import {
	beginAutomatedScreening,
	saveAutomatedReview,
	validateReviewFindings,
} from './automation-review';
import { withAutomationTransaction } from './database';
import { enqueueFindingsProcessing } from './screening-queue';
import { screeningOutcome } from './screening-outcome';

vi.mock('./database', () => ({
	withAutomationTransaction: vi.fn(),
	transitionSubmission: vi.fn(async (client, _submissionId, _from, to, _userId, event) => {
		const state = client.state as ReviewState;
		state.status = to;
		state.audit.push(event);
	}),
}));
vi.mock('./screening-queue', () => ({ enqueueFindingsProcessing: vi.fn() }));
vi.mock('server-only', () => ({}));

type ReviewState = {
	status: string;
	screenResults: Array<Record<string, unknown>>;
	findings: unknown[][];
	audit: string[];
};

function setupState(status = 'PENDING') {
	const state: ReviewState = { status, screenResults: [], findings: [], audit: [] };
	const client = {
		state,
		query: vi.fn(async (sql: string, values: unknown[] = []) => {
			if (sql.includes('SELECT status FROM submissions')) {
				return { rows: [{ status: state.status }] };
			}
			if (sql.includes('SELECT id, submission_id AS')) {
				return { rows: state.screenResults.slice(-1) };
			}
			if (sql.includes('INSERT INTO screen_results')) {
				const row = {
					id: `screen-${state.screenResults.length + 1}`,
					submissionId: '00000000-0000-4000-8000-000000000001',
					result: values[1],
					metadata: values[2],
				};
				state.screenResults.push(row);
				return { rows: [row] };
			}
			if (sql.includes('INSERT INTO findings')) {
				state.findings.push(values);
				return { rows: [] };
			}
			return { rows: [] };
		}),
	};
	vi.mocked(withAutomationTransaction).mockImplementation(async (_id, callback) =>
		callback(client as unknown as PoolClient, 'UK'),
	);
	return state;
}

describe('automation review', () => {
	beforeEach(() => {
		vi.clearAllMocks();
	});

	it('allows only PENDING to enter SCREENING and records one transition', async () => {
		const state = setupState();
		await expect(beginAutomatedScreening('submission-1')).resolves.toEqual({
			status: 'SCREENING',
			duplicate: false,
		});
		await expect(beginAutomatedScreening('submission-1')).resolves.toEqual({
			status: 'SCREENING',
			duplicate: true,
		});
		expect(state.status).toBe('SCREENING');
		expect(state.audit).toEqual(['Automated screening started']);
	});

	it('rejects other states from entering SCREENING', async () => {
		const state = setupState('PASSED');
		await expect(beginAutomatedScreening('submission-1')).rejects.toThrow(
			'Only pending submissions can start screening.',
		);
		expect(state.audit).toEqual([]);
	});

	it('assigns teams from the rulebook and rejects forged severity or team fields', () => {
		expect(
			validateReviewFindings(
				[{ ruleId: 'S1', evidence: 'fixed APR', severity: 'ABSOLUTE' }],
				'UK',
			),
		).toMatchObject([{ assignedTeam: 'SHARIAH', severity: 'ABSOLUTE' }]);
		expect(() =>
			validateReviewFindings(
				[{ ruleId: 'S1', evidence: 'fixed APR', severity: 'FIX' }],
				'UK',
			),
		).toThrow('does not match the rulebook');
		expect(() =>
			validateReviewFindings(
				[
					{
						ruleId: 'S1',
						evidence: 'fixed APR',
						severity: 'ABSOLUTE',
						assignedTeam: 'COMPLIANCE',
					},
				],
				'UK',
			),
		).toThrow('requires only ruleId, evidence, and severity');
	});

	it('applies the existing outcome precedence deterministically', () => {
		expect(screeningOutcome('COMPLETED', ['FIX', 'ESCALATE', 'ABSOLUTE'])).toBe('REJECTED');
		expect(screeningOutcome('COMPLETED', ['FIX', 'ESCALATE'])).toBe('ESCALATED');
		expect(screeningOutcome('COMPLETED', ['FIX'])).toBe('CHANGES_REQUESTED');
		expect(screeningOutcome('COMPLETED', [])).toBe('IN_REVIEW');
		expect(screeningOutcome('FAILED', ['ABSOLUTE'])).toBe('FAILED');
	});

	it('saves and queues one result when the callback is repeated', async () => {
		const state = setupState('SCREENING');
		const metadata = { automation: 'n8n', automationRunId: 'run-1' };
		const findings = [{ ruleId: 'S1', evidence: 'fixed APR', severity: 'ABSOLUTE' }];
		await saveAutomatedReview('submission-1', findings, metadata);
		const duplicate = await saveAutomatedReview('submission-1', [], metadata);
		expect(state.screenResults).toHaveLength(1);
		expect(state.findings).toHaveLength(1);
		expect(enqueueFindingsProcessing).toHaveBeenCalledTimes(1);
		expect(duplicate.duplicate).toBe(true);
	});
});
