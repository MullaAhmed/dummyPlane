import { useCallback, useRef } from "react";
import { holdAnswers } from "./answerHold";

/**
 * The ref of the element that holds a question's buttons (`./answerHold.ts`): they wait when it comes, and again each time
 * `question` changes. `null` asks nothing: its buttons are plain ones.
 */
export function useAnswerHold(question: unknown): (box: HTMLElement | null) => void {
  const end = useRef<(() => void) | null>(null);
  return useCallback(
    (box: HTMLElement | null) => {
      end.current?.();
      end.current = box && question !== null ? holdAnswers(box) : null;
    },
    // A new question makes a new ref, which React hands the element again.
    [question],
  );
}
