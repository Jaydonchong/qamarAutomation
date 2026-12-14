'use client';

import { type FormEvent, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ApiError, apiRequest } from '@/lib/content-review-api';
import styles from '../app.module.css';

type LoginResponse = { accessToken: string };

export default function LoginPage() {
	const router = useRouter();
	const [username, setUsername] = useState('');
	const [password, setPassword] = useState('');
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const [isSubmitting, setIsSubmitting] = useState(false);

	async function handleSubmit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setErrorMessage(null);
		setIsSubmitting(true);

		try {
			const { accessToken } = await apiRequest<LoginResponse>('/auth/login', {
				method: 'POST',
				body: JSON.stringify({ username, password }),
			});
			window.sessionStorage.setItem('qamar-access-token', accessToken);
			router.replace('/dashboard');
		} catch (error) {
			setErrorMessage(
				error instanceof ApiError
					? error.message
					: 'Sign-in could not reach the server. Try again.',
			);
		} finally {
			setIsSubmitting(false);
		}
	}

	return (
		<main className={styles.loginScreen}>
			<section
				className={styles.loginCard}
				aria-labelledby="login-title"
			>
				<Link
					className={styles.brand}
					href="/login"
					aria-label="Qamar Invest content review"
				>
					<span
						className={styles.brandMark}
						aria-hidden="true"
					>
						Q
					</span>
					<span>Qamar Invest</span>
				</Link>
				<p className={styles.eyebrow}>Content review</p>
				<h1
					className={styles.loginTitle}
					id="login-title"
				>
					Sign in to continue
				</h1>
				<p className={styles.loginCopy}>
					Review drafts, check findings, and record your decision.
				</p>
				<form
					className={styles.fieldList}
					onSubmit={handleSubmit}
				>
					<label className={styles.field}>
						<span className={styles.fieldLabel}>Username</span>
						<input
							className={styles.textInput}
							name="username"
							autoComplete="username"
							value={username}
							onChange={(event) => setUsername(event.currentTarget.value)}
							required
						/>
					</label>
					<label className={styles.field}>
						<span className={styles.fieldLabel}>Password</span>
						<input
							className={styles.textInput}
							name="password"
							type="password"
							autoComplete="current-password"
							value={password}
							onChange={(event) => setPassword(event.currentTarget.value)}
							required
						/>
					</label>
					{errorMessage && (
						<p
							className={styles.errorMessage}
							role="alert"
						>
							{errorMessage}
						</p>
					)}
					<button
						className={styles.primaryButton}
						type="submit"
						disabled={isSubmitting}
					>
						{isSubmitting ? 'Signing in…' : 'Sign in'}
					</button>
				</form>
				<p className={styles.loginNote}>
					Your account determines your role and region. Marketing submitters, Shariah
					reviewers, and Compliance reviewers use the same sign-in.
				</p>
			</section>
		</main>
	);
}
