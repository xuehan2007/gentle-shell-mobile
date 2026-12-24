// When each session's running turn started (epoch ms), kept across leaving the
// conversation and coming back, so the activity clock keeps counting instead
// of restarting on the fresh snapshot.

const turnStarts = new Map<string, number>();

export function turnStartOf(session: string): number | null {
  return turnStarts.get(session) ?? null;
}

export function rememberTurnStart(session: string, at: number): void {
  turnStarts.set(session, at);
}

export function forgetTurnStart(session: string): void {
  turnStarts.delete(session);
}
