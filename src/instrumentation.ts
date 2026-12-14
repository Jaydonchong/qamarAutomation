export async function register() {
	if (process.env.NEXT_RUNTIME === 'nodejs') {
		const { startScreeningQueue } = await import('@/server/content-review/screening-queue');
		await startScreeningQueue();
	}
}
