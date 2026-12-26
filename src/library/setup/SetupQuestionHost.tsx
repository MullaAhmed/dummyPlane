import { lazy, Suspense, useEffect, useState } from "react";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { toastError } from "@/lib/errorToast";
import { answerStartsWith, startShownStore, type StartAnswer, type StartPlace } from "@/agents/startQuestion";
import { projectsStore } from "@/store/projects";
import { setupWaiting } from "../ipc";
import { setupMessages } from "../setupMessages";
import { placeKey } from "../setupStore";
import type { SetupWaiting } from "../types";
import { STARTS_HOLD_BACK } from "./holds";

const SetupQuestion = lazy(() => import("./SetupQuestion"));

interface Asked {
  place: StartPlace;
  waiting: SetupWaiting;
  answer: (answer: StartAnswer) => void;
}

/** Null when it could not be looked at: the agent then starts without the project's setup, and Rust has it say so. */
const look = (place: StartPlace) =>
  setupWaiting(place.projectId, place).catch((error: unknown) => {
    console.warn("the project's setup was not looked at", error);
    return null;
  });

/** Answers the starts for the whole app, one question on screen at a time. Mounted once, by the app's root. */
export function SetupQuestionHost() {
  const [asked, setAsked] = useState<Asked | null>(null);
  useEffect(() => {
    startShownStore.setState({ shown: asked?.place ?? null });
    return () => startShownStore.setState({ shown: null });
  }, [asked]);

  useEffect(() => {
    if (!STARTS_HOLD_BACK) return;
    // Several agents started at once in one place are one question.
    const pending = new Map<string, Promise<StartAnswer>>();
    let turn: Promise<StartAnswer> = Promise.resolve("start");
    let open: ((answer: StartAnswer) => void) | null = null;
    const question = async (place: StartPlace): Promise<StartAnswer> => {
      if (!(await look(place))?.ask) return "start";
      turn = turn.then(async () => {
        // Looked at again when its turn comes: the question before it may have settled this one.
        const waiting = await look(place);
        if (!waiting?.ask) return "start";
        return new Promise<StartAnswer>((resolve) => {
          open = (answer) => {
            open = null;
            setAsked(null);
            resolve(answer);
          };
          setAsked({ place, waiting, answer: open });
        });
      });
      return turn;
    };
    answerStartsWith((place) => {
      // A browser's is a question of its own: a yes to the person's start is none to it.
      const key = JSON.stringify([placeKey(place.projectId, place), place.browser ?? null]);
      const same = pending.get(key) ?? question(place).finally(() => pending.delete(key));
      pending.set(key, same);
      return same;
    });
    return () => {
      answerStartsWith(null);
      open?.("cancelled");
    };
  }, []);

  if (!asked) return null;
  const project = projectsStore.getState().projects.find(({ id }) => id === asked.place.projectId)?.name ?? "";
  // A question that cannot be drawn is no answer: nothing starts, and it is said, as the start waits on it.
  const notShown = asked.place.message ? setupMessages.questionNotSent : setupMessages.questionFailed;
  const failed = () => {
    toastError(notShown);
    asked.answer("cancelled");
  };
  return (
    <ErrorBoundary scope="setup question" fallback={() => null} resetKey={asked} onError={failed}>
      <Suspense fallback={null}>
        <SetupQuestion key={placeKey(asked.place.projectId, asked.place)} project={project} place={asked.place} waiting={asked.waiting} onAnswer={asked.answer} />
      </Suspense>
    </ErrorBoundary>
  );
}
