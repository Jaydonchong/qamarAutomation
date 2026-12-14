import type { SubmissionStatus } from './model';

export function screeningOutcome(
	result: 'COMPLETED' | 'FAILED',
	severities: Iterable<string>,
): SubmissionStatus {
	if (result === 'FAILED') {
		return 'FAILED';
	}
	const found = new Set(severities);
	return found.has('ABSOLUTE')
		? 'REJECTED'
		: found.has('ESCALATE')
			? 'ESCALATED'
			: found.has('FIX')
				? 'CHANGES_REQUESTED'
				: 'IN_REVIEW';
}
