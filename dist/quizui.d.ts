import { type Context } from "./freeroam.js";
import type { AirspaceFile } from "./airspace.js";
import { type Attempt, type Generate, type QuizResult } from "./quiz.js";
import { type Scene } from "./scene.js";
import type { QuizMode } from "./ui.js";
/** Maximum airport procedure files fetched for an unfiltered quiz on large national maps (e.g. USA's 2,889 airports). */
export declare const MAX_QUIZ_AIRPORTS = 24;
/** Picks which airport procedure files a quiz should load: honors explicit mode or generator filters, keeps all
 * airports on regional maps (up to 48), and samples up to the remaining `max` cap on large national maps only when
 * at least one procedure-capable generator has no airport filter. */
export declare function selectQuizAirports(data: Pick<AirspaceFile, "airports" | "projection">, explicit?: string[], rng?: () => number, max?: number, gens?: readonly Generate[]): string[];
/**
 * Resolves once the first question shows. explore: leave into free roam from the scene on screen; the quiz's DOM is gone
 * by then, and back (while the quiz is unfinished) returns to it. resume: the attempt to carry on with, and whether its
 * current question was already answered.
 */
export declare function quiz(c: Context, mode: QuizMode, onResult: (r: QuizResult) => void, explore: (from: Scene, back?: () => void) => void, resume?: {
    a: Attempt;
    answered: boolean;
    height?: 1 | 4;
}): Promise<void>;
