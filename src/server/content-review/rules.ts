import 'server-only';

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FindingSeverity, Region, ReviewTeam } from './model';

interface Rule {
	id: string;
	team: 'Shariah' | 'Compliance';
	severity: FindingSeverity;
	region: string[];
	rule: string;
}

const rulebook = JSON.parse(readFileSync(join(process.cwd(), 'screening-rules.txt'), 'utf8')) as {
	rules: Rule[];
};

export function findRule(ruleId: string, region: Region): Rule | undefined {
	return rulebook.rules.find((rule) => rule.id === ruleId && rule.region.includes(region));
}

export function reviewTeamFor(rule: Rule): ReviewTeam {
	return rule.team === 'Shariah' ? 'SHARIAH' : 'COMPLIANCE';
}
