import 'server-only';

import { jobQueue } from '@/server/adapters/pg-boss.adapter';
import { env } from '@/server/config/environment';
import type { SubmissionStatus } from './model';
import { withAutomationTransaction, transitionSubmission } from './database';
import { HttpError } from './http';
import { screeningOutcome } from './screening-outcome';

const screeningQueueName = 'submission-screening';
const findingsQueueName = 'submission-findings-processing';

type ScreeningJob = { submissionId: string };

let startup: Promise<void> | undefined;

export function startBackgroundWorkers(): Promise<void> {
	if (!startup) {
		startup = (async () => {
			await jobQueue.start();
			await Promise.all([
				jobQueue.createQueue(screeningQueueName),
				jobQueue.createQueue(findingsQueueName),
			]);
			await jobQueue.work<ScreeningJob>(screeningQueueName, async (jobs) => {
				for (const job of jobs) {
					await forwardToScreeningWorkflow(job.data.submissionId);
				}
			});
			await jobQueue.work<ScreeningJob>(findingsQueueName, async (jobs) => {
				for (const job of jobs) {
					await processScreeningFindings(job.data.submissionId);
				}
			});
		})();
	}
	return startup;
}

export async function enqueueSubmissionScreening(submissionId: string): Promise<void> {
	await withAutomationTransaction(submissionId, async (client) => {
		const { rows } = await client.query<{ status: string }>(
			'SELECT status FROM submissions WHERE id = $1 FOR UPDATE',
			[submissionId],
		);
		if (rows[0].status !== 'PENDING') {
			throw new HttpError(409, 'INVALID_STATE', 'Only pending submissions can be queued.');
		}
	});

	try {
		const jobId = await jobQueue.send<ScreeningJob>(screeningQueueName, { submissionId });
		if (!jobId) {
			throw new Error('The screening queue did not accept the job.');
		}
	} catch {
		await withAutomationTransaction(submissionId, async (client) => {
			await transitionSubmission(
				client,
				submissionId,
				'PENDING',
				'FAILED',
				null,
				'Screening queue failed',
			);
		});
		throw new HttpError(503, 'SCREENING_QUEUE_UNAVAILABLE', 'Screening could not be queued.');
	}
}

export async function enqueueFindingsProcessing(submissionId: string): Promise<void> {
	try {
		const jobId = await jobQueue.send<ScreeningJob>(findingsQueueName, { submissionId });
		if (!jobId) {
			throw new Error('The findings queue did not accept the job.');
		}
	} catch {
		await withAutomationTransaction(submissionId, async (client) => {
			const { rows } = await client.query<{ status: SubmissionStatus }>(
				'SELECT status FROM submissions WHERE id = $1 FOR UPDATE',
				[submissionId],
			);
			if (rows[0]?.status === 'SCREEN_COMPLETE') {
				await transitionSubmission(
					client,
					submissionId,
					'SCREEN_COMPLETE',
					'FAILED',
					null,
					'Findings processing queue failed',
				);
			}
		});
		throw new HttpError(503, 'FINDINGS_QUEUE_UNAVAILABLE', 'Findings could not be queued.');
	}
}

async function forwardToScreeningWorkflow(submissionId: string): Promise<void> {
	const shouldForward = await withAutomationTransaction(submissionId, async (client) => {
		const { rows } = await client.query<{ status: string }>(
			'SELECT status FROM submissions WHERE id = $1 FOR UPDATE',
			[submissionId],
		);
		return rows[0]?.status === 'PENDING';
	});
	if (!shouldForward) {
		return;
	}
	try {
		const response = await fetch(
			`${env.screeningWebhookBaseUrl}/submissions/${submissionId}/screen`,
			{ method: 'POST' },
		);
		if (!response.ok) {
			throw new Error(`Screening webhook returned HTTP ${response.status}.`);
		}
	} catch (error) {
		await withAutomationTransaction(submissionId, async (client) => {
			const { rows } = await client.query<{ status: string }>(
				'SELECT status FROM submissions WHERE id = $1 FOR UPDATE',
				[submissionId],
			);
			if (rows[0]?.status === 'PENDING') {
				await transitionSubmission(
					client,
					submissionId,
					'PENDING',
					'FAILED',
					null,
					'Screening workflow unavailable',
				);
			}
		});
		throw error;
	}
}

async function processScreeningFindings(submissionId: string): Promise<void> {
	await withAutomationTransaction(submissionId, async (client) => {
		const { rows: submissions } = await client.query<{ status: SubmissionStatus }>(
			'SELECT status FROM submissions WHERE id = $1 FOR UPDATE',
			[submissionId],
		);
		if (submissions[0]?.status !== 'SCREEN_COMPLETE') {
			return;
		}

		const { rows: screenResults } = await client.query<{
			id: string;
			result: 'COMPLETED' | 'FAILED';
		}>(
			`SELECT id, result FROM screen_results
			 WHERE submission_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
			[submissionId],
		);
		const screenResult = screenResults[0];
		if (!screenResult) {
			throw new HttpError(409, 'SCREEN_RESULT_MISSING', 'Screening result is missing.');
		}

		const { rows: findings } = await client.query<{ severity: string }>(
			'SELECT severity FROM findings WHERE screen_result_id = $1',
			[screenResult.id],
		);
		const nextStatus = screeningOutcome(
			screenResult.result,
			findings.map(({ severity }) => severity),
		);
		await transitionSubmission(
			client,
			submissionId,
			'SCREEN_COMPLETE',
			nextStatus,
			null,
			'Findings processed',
		);
	});
}
