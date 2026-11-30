import type { VerificationOutcome } from "./types";

export interface VerificationAttemptCallbacks {
  onReset: () => void;
  onComplete: (outcome: VerificationOutcome) => void;
  verifyFn: (id: string, options?: { signal?: AbortSignal }) => Promise<VerificationOutcome>;
}

export interface VerificationCoordinator {
  run: (cleanId: string, callbacks: VerificationAttemptCallbacks) => Promise<VerificationOutcome | null>;
  cancel: () => void;
}

/**
 * Coordinates overlapping passport verification attempts using monotonic
 * sequence numbers and AbortController so stale async responses can never
 * overwrite newer results or trigger stale UI updates.
 */
export function createVerificationCoordinator(): VerificationCoordinator {
  let latestSeq = 0;
  let activeController: AbortController | null = null;

  return {
    async run(cleanId, callbacks) {
      const trimmed = cleanId.trim();
      if (!trimmed) {
        return null;
      }

      if (activeController) {
        activeController.abort(new Error("Superseded by a newer verification attempt."));
      }

      const controller = new AbortController();
      activeController = controller;
      const attemptSeq = ++latestSeq;

      callbacks.onReset();

      let outcome: VerificationOutcome;
      try {
        outcome = await callbacks.verifyFn(trimmed, { signal: controller.signal });
      } catch (err) {
        if (attemptSeq !== latestSeq || controller.signal.aborted) {
          return null;
        }
        outcome = {
          status: "UNVERIFIABLE",
          verification_id: trimmed,
          data: null,
          httpStatus: null,
          error: err instanceof Error ? err.message : "Verification request failed.",
          fetchedAt: null,
        };
      }

      if (attemptSeq !== latestSeq || controller.signal.aborted) {
        return null;
      }

      if (activeController === controller) {
        activeController = null;
      }
      callbacks.onComplete(outcome);
      return outcome;
    },

    cancel() {
      latestSeq += 1;
      if (activeController) {
        activeController.abort(new Error("Verification cancelled."));
        activeController = null;
      }
    },
  };
}

/**
 * Single-attempt convenience wrapper backed by a coordinator instance.
 */
export async function executeVerificationAttempt(
  cleanId: string,
  callbacks: VerificationAttemptCallbacks,
): Promise<VerificationOutcome | null> {
  return createVerificationCoordinator().run(cleanId, callbacks);
}
