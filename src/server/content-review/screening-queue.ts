import 'server-only';

import { jobQueue } from '@/server/adapters/pg-boss.adapter';
import { env } from '@/server/config/environment';
import { withAutomationTransaction, transitionSubmission } from './database';
import { HttpError } from './http';

const queueName = 'submission-screening';

type ScreeningJob = { submissionId: string };

let startup: Promise<void> | undefined;

export function startScreeningQueue(): Promise<void> {
	if (!startup) {
		startup = (async () => {
			await jobQueue.start();
			await jobQueue.createQueue(queueName);
			await jobQueue.work<ScreeningJob>(queueName, async (jobs) => {
				for (const job of jobs) {
					const response = await fetch(
						`${env.screeningWebhookBaseUrl}/submissions/${job.data.submissionId}/findings`,
						{ method: 'POST' },
					);
					if (!response.ok) {
						throw new Error(`Screening webhook returned HTTP ${response.status}.`);
					}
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
		const currentStatus = rows[0].status;
		if (!['PENDING', 'FAILED', 'CHANGES_REQUESTED'].includes(currentStatus)) {
			throw new HttpError(
				409,
				'INVALID_STATE',
				'This submission cannot be queued for screening.',
			);
		}
		await transitionSubmission(
			client,
			submissionId,
			currentStatus,
			'SCREENING',
			null,
			'Screening queued',
		);
	});

	try {
		await startScreeningQueue();
		const jobId = await jobQueue.send<ScreeningJob>(queueName, { submissionId });
		if (!jobId) {
			throw new Error('The screening queue did not accept the job.');
		}
	} catch {
		await withAutomationTransaction(submissionId, async (client) => {
			const { rows } = await client.query<{ status: string }>(
				'SELECT status FROM submissions WHERE id = $1 FOR UPDATE',
				[submissionId],
			);
			if (rows[0].status === 'SCREENING') {
				await transitionSubmission(
					client,
					submissionId,
					'SCREENING',
					'FAILED',
					null,
					'Screening queue failed',
				);
			}
		});
		throw new HttpError(503, 'SCREENING_QUEUE_UNAVAILABLE', 'Screening could not be queued.');
	}
}
