import Link from 'next/link';

const workflowSteps = [
	{
		number: '01',
		title: 'Submit content',
		description: 'Marketing adds a draft and selects its region and channel.',
	},
	{
		number: '02',
		title: 'Screen against rules',
		description: 'Automated checks flag issues for the right review teams.',
	},
	{
		number: '03',
		title: 'Review and decide',
		description: 'Reviewers record decisions, with each change in the audit log.',
	},
];

export default function Home() {
	return (
		<main className="workspace">
			<header className="site-header">
				<Link
					className="brand"
					href="/"
					aria-label="Qamar content review home"
				>
					<span
						className="brand-mark"
						aria-hidden="true"
					>
						Q
					</span>
					<span>Qamar</span>
				</Link>
				<span className="header-label">Content review</span>
			</header>

			<section
				className="intro"
				aria-labelledby="page-title"
			>
				<p className="eyebrow">Marketing review workspace</p>
				<h1 id="page-title">Clear checks. Confident decisions.</h1>
				<p className="intro-copy">
					Review marketing content against the rulebook before it goes live.
				</p>
			</section>

			<section
				className="workflow"
				aria-labelledby="workflow-title"
			>
				<div className="section-heading">
					<h2 id="workflow-title">How the review works</h2>
					<p>One submission, from first check to final decision.</p>
				</div>
				<ol className="workflow-list">
					{workflowSteps.map((step) => (
						<li
							className="workflow-step"
							key={step.number}
						>
							<span className="step-number">{step.number}</span>
							<h3>{step.title}</h3>
							<p>{step.description}</p>
						</li>
					))}
				</ol>
			</section>

			<footer className="site-footer">
				<span>Qamar Invest case study</span>
				<span>Sample content only</span>
			</footer>
		</main>
	);
}
