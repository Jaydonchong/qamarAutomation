import { withAutomationTransaction, transitionSubmission } from './database';
import { HttpError } from './http';
import { findingSeverities, type FindingSeverity, type Region } from './model';
import { findRule, reviewTeamFor } from './rules';
import { enqueueFindingsProcessing } from './screening-queue';

type ReviewFindingInput = { ruleId: unknown; evidence: unknown; severity: unknown };
type ReviewMetadata = Record<string, unknown> & {
	automation: string;
	automationRunId: string;
};

export function validateReviewFindings(input: unknown, region: Region) {
	if (!Array.isArray(input)) {
		throw new HttpError(400, 'INVALID_FINDINGS', 'results must be an array.');
	}

	return input.map((candidate) => {
		if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
			throw new HttpError(400, 'INVALID_FINDING', 'Each result must be an object.');
		}
		const finding = candidate as ReviewFindingInput;
		const fields = Object.keys(candidate);
		if (
			fields.length !== 3 ||
			!fields.includes('ruleId') ||
			!fields.includes('evidence') ||
			!fields.includes('severity') ||
			typeof finding.ruleId !== 'string' ||
			typeof finding.evidence !== 'string' ||
			finding.evidence.trim().length === 0 ||
			!findingSeverities.includes(finding.severity as FindingSeverity)
		) {
			throw new HttpError(
				400,
				'INVALID_FINDING',
				'Each result requires only ruleId, evidence, and severity.',
			);
		}
		const rule = findRule(finding.ruleId, region);
		if (!rule || rule.severity !== finding.severity) {
			throw new HttpError(
				400,
				'INVALID_RULE',
				'Finding rule or severity does not match the rulebook.',
			);
		}
		return {
			ruleId: rule.id,
			evidence: finding.evidence,
			severity: rule.severity,
			assignedTeam: reviewTeamFor(rule),
			ruleSnapshot: { region, rule: rule.rule, severity: rule.severity },
		};
	});
}

export async function beginAutomatedScreening(submissionId: string) {
	return withAutomationTransaction(submissionId, async (client) => {
		const { rows } = await client.query<{ status: string }>(
			'SELECT status FROM submissions WHERE id = $1 FOR UPDATE',
			[submissionId],
		);
		if (rows[0].status === 'SCREENING') {
			return { status: 'SCREENING', duplicate: true };
		}
		if (rows[0].status !== 'PENDING') {
			throw new HttpError(
				409,
				'INVALID_STATE',
				'Only pending submissions can start screening.',
			);
		}
		await transitionSubmission(
			client,
			submissionId,
			'PENDING',
			'SCREENING',
			null,
			'Automated screening started',
		);
		return { status: 'SCREENING', duplicate: false };
	});
}

export async function saveAutomatedReview(
	submissionId: string,
	results: unknown,
	metadata: ReviewMetadata,
	result: 'COMPLETED' | 'FAILED' = 'COMPLETED',
) {
	let isDuplicate = false;
	const screenResult = await withAutomationTransaction(submissionId, async (client, region) => {
		const { rows: submissions } = await client.query<{ status: string }>(
			'SELECT status FROM submissions WHERE id = $1 FOR UPDATE',
			[submissionId],
		);
		if (submissions[0].status !== 'SCREENING') {
			const { rows: existing } = await client.query(
				`SELECT id, submission_id AS "submissionId", result, metadata,
					        created_at AS "createdAt", updated_at AS "updatedAt"
					 FROM screen_results WHERE submission_id = $1
					 ORDER BY created_at DESC, id DESC LIMIT 1`,
				[submissionId],
			);
			if (existing[0] && submissions[0].status !== 'PENDING') {
				isDuplicate = true;
				return existing[0];
			}
			throw new HttpError(
				409,
				'INVALID_STATE',
				'Only screening submissions can receive results.',
			);
		}

		const findings = result === 'COMPLETED' ? validateReviewFindings(results, region) : [];
		const { rows } = await client.query(
			`INSERT INTO screen_results (submission_id, result, metadata)
				 VALUES ($1, $2, $3)
				 RETURNING id, submission_id AS "submissionId", result, metadata,
				           created_at AS "createdAt", updated_at AS "updatedAt"`,
			[submissionId, result, JSON.stringify(metadata)],
		);
		for (const finding of findings) {
			await client.query(
				`INSERT INTO findings (screen_result_id, rule_id, evidence, severity, assigned_team, rule_snapshot)
					 VALUES ($1, $2, $3, $4, $5, $6)`,
				[
					rows[0].id,
					finding.ruleId,
					finding.evidence,
					finding.severity,
					finding.assignedTeam,
					JSON.stringify(finding.ruleSnapshot),
				],
			);
		}
		await transitionSubmission(
			client,
			submissionId,
			'SCREENING',
			'SCREEN_COMPLETE',
			null,
			'Screening completed',
		);
		return rows[0];
	});

	if (!isDuplicate) {
		await enqueueFindingsProcessing(submissionId);
	}
	return {
		screenResult,
		status: isDuplicate ? undefined : 'SCREEN_COMPLETE',
		duplicate: isDuplicate,
	};
}
