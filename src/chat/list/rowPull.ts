import { chatPulls, type ChatPull } from "@/engine/code/pulls";

/** The pull request a chat's row says: the one the chat is about, how they stand, and how many more it has. */
export interface RowPull {
  number: number;
  state: NonNullable<ChatPull["state"]>;
  others: number;
}

/** From the chat's row in the engine's list: by chat id, only those that have one. */
export function rowPulls(records: Readonly<Record<string, unknown>>): Record<string, RowPull> {
  return Object.fromEntries(
    Object.entries(records).flatMap(([id, record]): [string, RowPull][] => {
      const { current, badge } = chatPulls(record);
      return current && badge ? [[id, { number: current.ref.number, state: badge.state, others: badge.others }]] : [];
    }),
  );
}
