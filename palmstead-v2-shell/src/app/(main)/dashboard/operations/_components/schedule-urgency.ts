import { workspaceDeadline, workspaceDateOnly } from "./schedule-time.ts";

export interface ScheduleUrgencyItem {
	date: string;
	startTime: string | null;
	endTime: string | null;
	status: string;
}

export interface ScheduleUrgency<T extends ScheduleUrgencyItem> {
	overdue: T[];
	dueToday: T[];
	dueSoon: T[];
}

function taskDeadline(item: ScheduleUrgencyItem): number | null {
	const time = item.endTime || item.startTime;
	const deadline = workspaceDeadline(item.date, time ? time.slice(0, 5) : "23:59");
	return deadline === null || time ? deadline : deadline + 59_999;
}

export function getScheduleUrgency<T extends ScheduleUrgencyItem>(
	items: T[],
	now: Date,
	soonThrough: Date,
): ScheduleUrgency<T> {
	const nowTime = now.getTime();
	const soonTime = soonThrough.getTime();
	const today = workspaceDateOnly(now);
	const overdue: T[] = [];
	const dueToday: T[] = [];
	const dueSoon: T[] = [];

	for (const item of items) {
		if (item.status !== "open") continue;
		const deadline = taskDeadline(item);
		if (deadline === null) continue;
		if (deadline < nowTime) overdue.push(item);
		else if (item.date === today) dueToday.push(item);
		else if (deadline <= soonTime) dueSoon.push(item);
	}

	const byDeadline = (a: T, b: T) =>
		(taskDeadline(a) ?? Number.POSITIVE_INFINITY) -
		(taskDeadline(b) ?? Number.POSITIVE_INFINITY);
	overdue.sort(byDeadline);
	dueToday.sort(byDeadline);
	dueSoon.sort(byDeadline);
	return { overdue, dueToday, dueSoon };
}

