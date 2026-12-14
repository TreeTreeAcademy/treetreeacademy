// Shared font-size steps + safe localStorage helpers for the shadowing view and the teleprompter.
export const FS_STEPS = [0.75, 0.85, 1, 1.15, 1.3, 1.5, 1.75, 2];
export const stepIdx = (i: number, d: number) => Math.max(0, Math.min(FS_STEPS.length - 1, i + d));
export const readLS = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
export const writeLS = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };
