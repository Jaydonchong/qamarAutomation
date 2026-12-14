'use client';

import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
	apiRequest,
	ApiError,
	type SubmissionDetail,
	type SubmissionSummary,
	type UserProfile,
} from '@/lib/content-review-api';
import {
	channels,
	submissionStatuses,
	type Channel,
	type SubmissionStatus,
} from '@/server/content-review/model';
import styles from '../app.module.css';

type SubmissionListResponse = { submissions: SubmissionSummary[] };
type SubmissionDetailResponse = { submission: SubmissionDetail };
type ReviewDecision = 'APPROVED' | 'REJECTED';
type Draft = { title: string; channel: Channel | ''; content: string };

const accessTokenKey = 'qamar-access-token';
const statusLabels: Record<SubmissionStatus, string> = {
	PENDING: 'Pending',
	SCREENING: 'Screening',
	SCREEN_COMPLETE: 'Screen complete',
	IN_REVIEW: 'In review',
	ESCALATED: 'Escalated',
	CHANGES_REQUESTED: 'Changes needed',
	FAILED: 'Screening failed',
	PASSED: 'Approved',
	REJECTED: 'Rejected',
};
const channelLabels: Record<Channel, string> = {
	INSTAGRAM_CAPTION: 'Instagram caption',
	EMAIL: 'Email',
	BLOG_EXCERPT: 'Blog excerpt',
	LANDING_PAGE: 'Landing page',
};
const reviewableEditStatuses = new Set<SubmissionStatus>([
	'PENDING',
	'FAILED',
	'CHANGES_REQUESTED',
]);

function errorMessage(error: unknown): string {
	return error instanceof ApiError
		? error.message
		: 'The request could not reach the server. Try again.';
}

function roleLabel(role: UserProfile['role']): string {
	if (role === 'SUBMITTER') return 'Marketing · Submitter';
	if (role === 'SHARIAH') return 'Shariah Reviewer';
	return 'Compliance Reviewer';
}

async function fetchSubmissions(token: string): Promise<SubmissionSummary[]> {
	const { submissions } = await apiRequest<SubmissionListResponse>('/submissions', { token });
	return submissions;
}

export default function DashboardPage() {
	const router = useRouter();
	const dialogRef = useRef<HTMLDialogElement>(null);
	const [token, setToken] = useState<string | null>(null);
	const [user, setUser] = useState<UserProfile | null>(null);
	const [submissions, setSubmissions] = useState<SubmissionSummary[]>([]);
	const [details, setDetails] = useState<Record<string, SubmissionDetail>>({});
	const [detailLoading, setDetailLoading] = useState<Record<string, boolean>>({});
	const [detailErrors, setDetailErrors] = useState<Record<string, string>>({});
	const [pageError, setPageError] = useState<string | null>(null);
	const [isReady, setIsReady] = useState(false);
	const [isRefreshing, setIsRefreshing] = useState(false);
	const [statusFilter, setStatusFilter] = useState<SubmissionStatus | 'ALL'>('ALL');
	const [pendingReviewId, setPendingReviewId] = useState<string | null>(null);
	const [actionMessage, setActionMessage] = useState<string | null>(null);
	const [isModalOpen, setIsModalOpen] = useState(false);
	const [editingSubmissionId, setEditingSubmissionId] = useState<string | null>(null);
	const [draft, setDraft] = useState<Draft>({ title: '', channel: '', content: '' });
	const [formError, setFormError] = useState<string | null>(null);
	const [isSaving, setIsSaving] = useState(false);

	useEffect(() => {
		let isCurrent = true;
		async function restoreSession() {
			const savedToken = window.sessionStorage.getItem(accessTokenKey);
			if (!savedToken) {
				router.replace('/login');
				return;
			}

			try {
				const { user: profile } = await apiRequest<{ user: UserProfile }>('/auth/me', {
					token: savedToken,
				});
				if (!isCurrent) return;
				setToken(savedToken);
				setUser(profile);
				setIsReady(true);
				setIsRefreshing(true);
				setSubmissions(await fetchSubmissions(savedToken));
			} catch (error) {
				if (!isCurrent) return;
				if (error instanceof ApiError && error.status === 401) {
					window.sessionStorage.removeItem(accessTokenKey);
					router.replace('/login');
					return;
				}
				setPageError(errorMessage(error));
			} finally {
				if (isCurrent) {
					setIsReady(true);
					setIsRefreshing(false);
				}
			}
		}

		void restoreSession();
		return () => {
			isCurrent = false;
		};
	}, [router]);

	useEffect(() => {
		const dialog = dialogRef.current;
		if (!dialog) return;
		if (isModalOpen && !dialog.open) dialog.showModal();
		if (!isModalOpen && dialog.open) dialog.close();
	}, [isModalOpen]);

	const visibleSubmissions = useMemo(
		() =>
			statusFilter === 'ALL'
				? submissions
				: submissions.filter((submission) => submission.status === statusFilter),
		[statusFilter, submissions],
	);

	const statusCounts = useMemo(() => {
		const counts = new Map<SubmissionStatus, number>();
		for (const submission of submissions) {
			counts.set(submission.status, (counts.get(submission.status) ?? 0) + 1);
		}
		return counts;
	}, [submissions]);

	async function refreshSubmissions() {
		if (!token) return;
		setIsRefreshing(true);
		setPageError(null);
		try {
			setSubmissions(await fetchSubmissions(token));
		} catch (error) {
			setPageError(errorMessage(error));
		} finally {
			setIsRefreshing(false);
		}
	}

	async function loadSubmissionDetail(submissionId: string, force = false) {
		if (!token || (!force && (details[submissionId] || detailLoading[submissionId]))) return;
		setDetailLoading((current) => ({ ...current, [submissionId]: true }));
		setDetailErrors((current) => ({ ...current, [submissionId]: '' }));
		try {
			const { submission } = await apiRequest<SubmissionDetailResponse>(
				`/submissions/${submissionId}`,
				{ token },
			);
			setDetails((current) => ({ ...current, [submissionId]: submission }));
		} catch (error) {
			setDetailErrors((current) => ({ ...current, [submissionId]: errorMessage(error) }));
		} finally {
			setDetailLoading((current) => ({ ...current, [submissionId]: false }));
		}
	}

	async function handleReview(submission: SubmissionSummary, decision: ReviewDecision) {
		if (!token || !user || !submission.canReview) return;
		setPendingReviewId(submission.id);
		setActionMessage(null);
		setPageError(null);
		try {
			await apiRequest(`/submissions/${submission.id}`, {
				token,
				method: 'PATCH',
				body: JSON.stringify({ reviewResult: decision }),
			});
			setSubmissions(await fetchSubmissions(token));
			await loadSubmissionDetail(submission.id, true);
			setActionMessage(
				decision === 'APPROVED'
					? `Approval recorded by ${roleLabel(user.role)}.`
					: `Rejection recorded by ${roleLabel(user.role)}.`,
			);
		} catch (error) {
			await refreshSubmissions();
			setPageError(errorMessage(error));
		} finally {
			setPendingReviewId(null);
		}
	}

	function openCreateModal() {
		setEditingSubmissionId(null);
		setDraft({ title: '', channel: '', content: '' });
		setFormError(null);
		setIsModalOpen(true);
	}

	function openEditModal(submission: SubmissionDetail) {
		setEditingSubmissionId(submission.id);
		setDraft({
			title: submission.title,
			channel: submission.channel,
			content: submission.content,
		});
		setFormError(null);
		setIsModalOpen(true);
	}

	function signOut() {
		window.sessionStorage.removeItem(accessTokenKey);
		router.replace('/login');
	}

	async function handleSubmissionSave(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!token || !draft.channel) return;
		setFormError(null);
		setIsSaving(true);
		const path = editingSubmissionId ? `/submissions/${editingSubmissionId}` : '/submissions';
		try {
			await apiRequest(path, {
				token,
				method: editingSubmissionId ? 'PATCH' : 'POST',
				body: JSON.stringify({
					title: draft.title,
					channel: draft.channel,
					content: draft.content,
				}),
			});
			setIsModalOpen(false);
			setActionMessage(
				editingSubmissionId ? 'Submission updated.' : 'Submission submitted for screening.',
			);
		} catch (error) {
			setFormError(errorMessage(error));
			return;
		} finally {
			setIsSaving(false);
		}
		try {
			setSubmissions(await fetchSubmissions(token));
		} catch (error) {
			setPageError(errorMessage(error));
		}
	}

	if (!isReady || !user) {
		return (
			<main className={styles.loadingScreen}>
				<p>{pageError ?? 'Loading your review workspace…'}</p>
				{pageError && (
					<button
						className={styles.secondaryButton}
						onClick={() => window.location.reload()}
					>
						Retry
					</button>
				)}
			</main>
		);
	}

	const isSubmitter = user.role === 'SUBMITTER';
	const roleHasReviewActions = user.role === 'SHARIAH' || user.role === 'COMPLIANCE';

	return (
		<main className={styles.appShell}>
			<header className={styles.appHeader}>
				<Link
					className={styles.brand}
					href="/dashboard"
					aria-label="Qamar Invest content review"
				>
					<span
						className={styles.brandMark}
						aria-hidden="true"
					>
						Q
					</span>
					<span>
						Qamar Invest <span className={styles.brandCaption}>/ Content review</span>
					</span>
				</Link>
				<div className={styles.headerMeta}>
					<span>{user.username}</span>
					<button
						className={styles.secondaryButton}
						type="button"
						onClick={signOut}
					>
						Sign out
					</button>
				</div>
			</header>

			<div className={styles.appContent}>
				<div className={styles.dashboardIntro}>
					<div>
						<p className={styles.eyebrow}>Content review</p>
						<h1 className={styles.dashboardTitle}>Submissions</h1>
						<p className={styles.mutedCopy}>
							Screen and review marketing content before publication.
						</p>
					</div>
					{isSubmitter && (
						<button
							className={styles.primaryButton}
							type="button"
							onClick={openCreateModal}
						>
							＋ New submission
						</button>
					)}
				</div>

				<section
					className={styles.accountContext}
					aria-label="Signed-in account and access scope"
				>
					<p>
						<strong>{roleLabel(user.role)}</strong>
						<span>
							{user.region} ·{' '}
							{isSubmitter ? 'Only your submissions' : 'Regional review queue'}
						</span>
					</p>
					<p>
						<strong>{isSubmitter ? 'Your queue' : 'Review queue'}</strong>
						<span>{submissions.length} submissions</span>
					</p>
				</section>

				<div
					className={styles.filterToolbar}
					role="group"
					aria-label="Filter submissions by status"
				>
					<span className={styles.filterLabel}>Filter by status</span>
					<button
						className={`${styles.filterButton} ${statusFilter === 'ALL' ? styles.filterSelected : ''}`}
						type="button"
						aria-pressed={statusFilter === 'ALL'}
						onClick={() => setStatusFilter('ALL')}
					>
						All <span aria-hidden="true">{submissions.length}</span>
					</button>
					{submissionStatuses.map((status) => (
						<button
							className={`${styles.filterButton} ${statusFilter === status ? styles.filterSelected : ''}`}
							key={status}
							type="button"
							aria-pressed={statusFilter === status}
							onClick={() => setStatusFilter(status)}
						>
							{statusLabels[status]}{' '}
							<span aria-hidden="true">{statusCounts.get(status) ?? 0}</span>
						</button>
					))}
				</div>

				{pageError && (
					<p
						className={styles.errorMessage}
						role="alert"
					>
						{pageError}
					</p>
				)}
				{isRefreshing && (
					<p
						className={styles.loadingMessage}
						role="status"
					>
						Refreshing submissions…
					</p>
				)}
				{visibleSubmissions.length > 0 ? (
					<div
						className={styles.submissionList}
						aria-label="Submissions"
					>
						{visibleSubmissions.map((submission) => {
							const detail = details[submission.id];
							const rowCanReview = roleHasReviewActions && submission.canReview;
							const canEdit =
								isSubmitter && reviewableEditStatuses.has(submission.status);
							return (
								<div
									className={styles.submissionRow}
									key={submission.id}
								>
									<details
										className={styles.submission}
										onToggle={(event) => {
											if (event.currentTarget.open)
												void loadSubmissionDetail(submission.id);
										}}
									>
										<summary className={styles.submissionSummary}>
											<span className={styles.submissionCopy}>
												<strong className={styles.submissionTitle}>
													{submission.title}
												</strong>
												<span className={styles.submissionDescription}>
													{submission.description}
												</span>
											</span>
											<span className={styles.submissionChips}>
												<span
													className={styles.channelChip}
													data-channel={submission.channel}
												>
													{channelLabels[submission.channel]}
												</span>
												<span
													className={styles.statusChip}
													data-status={submission.status}
												>
													{statusLabels[submission.status]}
												</span>
											</span>
											<span
												className={styles.summaryChevron}
												aria-hidden="true"
											>
												⌄
											</span>
										</summary>
										<div className={styles.submissionBody}>
											{detailLoading[submission.id] && (
												<p role="status">Loading submission details…</p>
											)}
											{detailErrors[submission.id] && (
												<div>
													<p
														className={styles.errorMessage}
														role="alert"
													>
														{detailErrors[submission.id]}
													</p>
													<button
														className={styles.secondaryButton}
														type="button"
														onClick={() =>
															void loadSubmissionDetail(
																submission.id,
																true,
															)
														}
													>
														Retry
													</button>
												</div>
											)}
											{detail && (
												<>
													<section className={styles.detailBlock}>
														<h2 className={styles.detailTitle}>
															Submitted content
														</h2>
														<pre className={styles.contentQuote}>
															{detail.content}
														</pre>
														{canEdit && (
															<div className={styles.detailActions}>
																<button
																	className={
																		styles.secondaryButton
																	}
																	type="button"
																	onClick={() =>
																		openEditModal(detail)
																	}
																>
																	Edit submission
																</button>
															</div>
														)}
													</section>
													<section className={styles.detailBlock}>
														<h2 className={styles.detailTitle}>
															Screening findings
														</h2>
														{detail.screenResult?.findings.length ? (
															<ul className={styles.findingList}>
																{detail.screenResult.findings.map(
																	(finding) => (
																		<li
																			className={
																				styles.finding
																			}
																			key={finding.id}
																		>
																			<strong>
																				{finding.severity} ·{' '}
																				{finding.ruleId} ·{' '}
																				{
																					finding.assignedTeam
																				}
																			</strong>
																			<p>
																				{finding.evidence}
																			</p>
																		</li>
																	),
																)}
															</ul>
														) : (
															<p className={styles.contentQuote}>
																No screening findings were returned.
															</p>
														)}
													</section>
													<section className={styles.detailBlock}>
														<h2 className={styles.detailTitle}>
															Audit history
														</h2>
														{detail.statusHistory.length ? (
															<div className={styles.auditTableWrap}>
																<table
																	className={styles.auditTable}
																>
																	<thead>
																		<tr>
																			<th scope="col">
																				Date time (ISO
																				timestamp)
																			</th>
																			<th scope="col">
																				Event
																			</th>
																			<th scope="col">
																				Actor
																			</th>
																		</tr>
																	</thead>
																	<tbody>
																		{detail.statusHistory.map(
																			(event) => (
																				<tr key={event.id}>
																					<td>
																						<time
																							dateTime={
																								event.timestamp
																							}
																						>
																							{
																								event.timestamp
																							}
																						</time>
																					</td>
																					<td>
																						{
																							event.event
																						}
																					</td>
																					<td>
																						{
																							event.actor
																						}
																					</td>
																				</tr>
																			),
																		)}
																	</tbody>
																</table>
															</div>
														) : (
															<p className={styles.mutedCopy}>
																No audit events yet.
															</p>
														)}
													</section>
												</>
											)}
										</div>
									</details>
									{rowCanReview && (
										<div
											className={styles.rowReviewActions}
											role="group"
											aria-label={`Review ${submission.title}`}
										>
											<button
												className={styles.approveButton}
												aria-label={`Approve ${submission.title}`}
												type="button"
												disabled={pendingReviewId === submission.id}
												onClick={() =>
													void handleReview(submission, 'APPROVED')
												}
											>
												{pendingReviewId === submission.id
													? 'Saving…'
													: 'Approve'}
											</button>
											<button
												className={styles.rejectButton}
												aria-label={`Reject ${submission.title}`}
												type="button"
												disabled={pendingReviewId === submission.id}
												onClick={() =>
													void handleReview(submission, 'REJECTED')
												}
											>
												Reject
											</button>
										</div>
									)}
								</div>
							);
						})}
					</div>
				) : (
					<section className={styles.emptyState}>
						<h2>
							{submissions.length
								? 'No submissions match this status'
								: 'No submissions yet'}
						</h2>
						<p>
							{submissions.length
								? 'Choose another status to return to the queue.'
								: 'New submissions will appear here after they are created.'}
						</p>
						{isSubmitter && submissions.length === 0 && (
							<button
								className={styles.primaryButton}
								type="button"
								onClick={openCreateModal}
							>
								＋ New submission
							</button>
						)}
					</section>
				)}
			</div>

			<footer className={styles.siteFooter}>
				<span>Qamar Invest case study</span>
				<span>Sample content only</span>
			</footer>

			{actionMessage && (
				<div
					className={styles.toast}
					role="status"
				>
					{actionMessage}
				</div>
			)}

			<dialog
				className={styles.dialog}
				ref={dialogRef}
				aria-labelledby="submission-dialog-title"
				onClose={() => setIsModalOpen(false)}
			>
				<div className={styles.modalHead}>
					<div>
						<p className={styles.eyebrow}>
							{editingSubmissionId ? 'Edit submission' : 'New draft'}
						</p>
						<h2
							className={styles.modalTitle}
							id="submission-dialog-title"
						>
							{editingSubmissionId ? 'Edit submission' : 'Create submission'}
						</h2>
						<p className={styles.mutedCopy}>
							Enter the content that marketing wants reviewed.
						</p>
					</div>
					<button
						className={styles.iconButton}
						type="button"
						aria-label="Close submission form"
						onClick={() => setIsModalOpen(false)}
					>
						×
					</button>
				</div>
				<form
					className={styles.modalForm}
					onSubmit={handleSubmissionSave}
				>
					<div className={styles.formGrid}>
						<label className={styles.field}>
							<span className={styles.fieldLabel}>
								Title <span>(required)</span>
							</span>
							<input
								className={styles.textInput}
								value={draft.title}
								onChange={(event) => {
									const title = event.currentTarget.value;
									setDraft((current) => ({ ...current, title }));
								}}
								required
							/>
						</label>
						<label className={styles.field}>
							<span className={styles.fieldLabel}>Region</span>
							<input
								className={styles.textInput}
								value={user.region}
								disabled
								readOnly
							/>
						</label>
						<label className={styles.field}>
							<span className={styles.fieldLabel}>
								Channel <span>(required)</span>
							</span>
							<select
								className={styles.textInput}
								value={draft.channel}
								onChange={(event) => {
									const channel = event.currentTarget.value as Channel | '';
									setDraft((current) => ({ ...current, channel }));
								}}
								required
							>
								<option
									value=""
									disabled
								>
									Select a channel
								</option>
								{channels.map((channel) => (
									<option
										value={channel}
										key={channel}
									>
										{channelLabels[channel]}
									</option>
								))}
							</select>
						</label>
						<label className={`${styles.field} ${styles.contentField}`}>
							<span className={styles.fieldLabel}>
								Content <span>(required)</span>
							</span>
							<textarea
								className={styles.textArea}
								value={draft.content}
								onChange={(event) => {
									const content = event.currentTarget.value;
									setDraft((current) => ({ ...current, content }));
								}}
								required
							/>
						</label>
					</div>
					{formError && (
						<p
							className={styles.errorMessage}
							role="alert"
						>
							{formError}
						</p>
					)}
					<div className={styles.modalActions}>
						<button
							className={styles.secondaryButton}
							type="button"
							onClick={() => setIsModalOpen(false)}
						>
							Cancel
						</button>
						<button
							className={styles.primaryButton}
							type="submit"
							disabled={isSaving}
						>
							{isSaving ? 'Submitting…' : 'Submit'}
						</button>
					</div>
				</form>
			</dialog>
		</main>
	);
}
