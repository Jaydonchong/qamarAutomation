import { isAutomationRequest } from '@/server/content-review/auth';
import { withAutomationTransaction, transitionSubmission } from '@/server/content-review/database';
import { HttpError, jsonError, requestJson, requireUuid } from '@/server/content-review/http';
import {
	findingSeverities,
	type FindingSeverity,
	type Region,
} from '@/server/content-review/model';
import { findRule, reviewTeamFor } from '@/server/content-review/rules';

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
		const isFailed = input.result === 'FAILED';
		if (
			(!isFailed && input.result !== 'COMPLETED') ||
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
			isFailed &&
			input.findings !== undefined &&
			(!Array.isArray(input.findings) || input.findings.length > 0)
		) {
			throw new HttpError(
				400,
				'INVALID_FINDINGS',
				'A failed screening cannot include findings.',
			);
		}
		if (!isFailed && !Array.isArray(input.findings)) {
			throw new HttpError(400, 'INVALID_FINDINGS', 'findings must be an array.');
		}

		const result = await withAutomationTransaction(submissionId, async (client, region) => {
			const currentResult = await client.query(
				'SELECT status FROM submissions WHERE id = $1 FOR UPDATE',
				[submissionId],
			);
			const currentStatus = currentResult.rows[0].status as string;
			if (!['PENDING', 'SCREENING', 'FAILED', 'CHANGES_REQUESTED'].includes(currentStatus)) {
				throw new HttpError(
					409,
					'INVALID_STATE',
					'This submission cannot be screened in its current state.',
				);
			}
			const findings = (input.findings ?? []) as unknown[];
			const validated = findings.map((candidate) => {
				if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
					throw new HttpError(400, 'INVALID_FINDING', 'Each finding must be an object.');
				}
				const finding = candidate as Record<string, unknown>;
				if (
					typeof finding.ruleId !== 'string' ||
					typeof finding.evidence !== 'string' ||
					!findingSeverities.includes(finding.severity as FindingSeverity)
				) {
					throw new HttpError(
						400,
						'INVALID_FINDING',
						'Each finding requires ruleId, evidence, and severity.',
					);
				}
				const rule = findRule(finding.ruleId, region as Region);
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
			const finalStatus = isFailed
				? 'FAILED'
				: validated.some((finding) => finding.severity === 'ABSOLUTE')
					? 'REJECTED'
					: validated.some((finding) => finding.severity === 'ESCALATE')
						? 'ESCALATED'
						: validated.some((finding) => finding.severity === 'FIX')
							? 'CHANGES_REQUESTED'
							: 'IN_REVIEW';
			const screenResult = await client.query(
				`INSERT INTO screen_results (submission_id, result, metadata)
				 VALUES ($1, $2, $3) RETURNING id, submission_id AS "submissionId", result,
				 metadata, created_at AS "createdAt", updated_at AS "updatedAt"`,
				[submissionId, input.result, JSON.stringify(metadata)],
			);
			for (const finding of validated) {
				await client.query(
					`INSERT INTO findings (screen_result_id, rule_id, evidence, severity, assigned_team, rule_snapshot)
					 VALUES ($1, $2, $3, $4, $5, $6)`,
					[
						screenResult.rows[0].id,
						finding.ruleId,
						finding.evidence,
						finding.severity,
						finding.assignedTeam,
						JSON.stringify(finding.ruleSnapshot),
					],
				);
			}
			const savedFindings = await client.query(
				`SELECT id, screen_result_id AS "screenResultId", rule_id AS "ruleId", evidence,
				        severity, assigned_team AS "assignedTeam", rule_snapshot AS "ruleSnapshot",
				        completed_at AS "completedAt", completed_by_user_id AS "completedByUserId"
				 FROM findings WHERE screen_result_id = $1 ORDER BY id`,
				[screenResult.rows[0].id],
			);
			await transitionSubmission(
				client,
				submissionId,
				currentStatus,
				'SCREEN_COMPLETE',
				null,
			);
			await transitionSubmission(client, submissionId, 'SCREEN_COMPLETE', finalStatus, null);
			return {
				screenResult: { ...screenResult.rows[0], findings: savedFindings.rows },
				status: finalStatus,
			};
		});
		return Response.json(result, { status: 201 });
	} catch (error) {
		return jsonError(error);
	}
}
