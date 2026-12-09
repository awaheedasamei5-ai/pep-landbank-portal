export type RawOperationsActivity = {
	id: string;
	issue_id: string;
	actor_key: string;
	verb: string;
	field: string | null;
	new_value: string | null;
	created_at: string;
};

export type ActivityLabels = {
	issues: ReadonlyMap<string, { project_id: string; sequence_id: number; name: string }>;
	projects: ReadonlyMap<string, { identifier: string }>;
	profiles: ReadonlyMap<string, string>;
	states: ReadonlyMap<string, { name: string }>;
};

export function describeRecentOperationsActivity(rows: RawOperationsActivity[], labels: ActivityLabels) {
	return rows.map((row) => {
		const issue = labels.issues.get(row.issue_id);
		const project = issue ? labels.projects.get(issue.project_id) : undefined;
		const newValue = row.field === "state" && row.new_value
			? (labels.states.get(row.new_value)?.name ?? "an unavailable status")
			: row.new_value;
		return {
			id: row.id,
			verb: row.verb,
			field: row.field,
			newValue,
			createdAt: row.created_at,
			actorName: labels.profiles.get(row.actor_key) ?? row.actor_key,
			issueName: issue?.name ?? "Unavailable work item",
			issueSequence: issue?.sequence_id ?? null,
			projectId: issue?.project_id ?? null,
			projectIdentifier: project?.identifier ?? "?",
			issueId: row.issue_id,
		};
	});
}
