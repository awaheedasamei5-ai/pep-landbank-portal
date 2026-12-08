export const starterSteps = [
  { key: "notice-board", label: "Find office announcements" },
  { key: "polls", label: "Find team polls" },
  { key: "feedback", label: "Find the team feedback space" },
] as const;

export type StarterStep = (typeof starterSteps)[number]["key"];
export type StarterState = { started: boolean; explored: StarterStep[] };
export const emptyStarter: StarterState = { started: false, explored: [] };

export function markWorkspaceSection(state: StarterState, section: string): StarterState {
  const step = starterSteps.find(item => item.key === section);
  if (!state.started || !step || state.explored.includes(step.key)) return state;
  return { ...state, explored: [...state.explored, step.key] };
}

export function startWorkspaceTour(state: StarterState, section: string): StarterState {
  return state.started ? state : markWorkspaceSection({ ...state, started: true }, section);
}
