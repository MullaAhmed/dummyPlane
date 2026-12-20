import { chatPulls, type ChatPull } from "@/engine/code/pulls";

/** The pull request a chat's row says: the one the chat is about, how they stand, and how many more it has. */
export interface RowPull {
  number: number;
  state: NonNullable<ChatPull["state"]>;
  others: number;
}

/** By the chat's row, which is another object only when something of the chat changed: news of one reads that one. */
const read = new WeakMap<object, RowPull | null>();

function rowPull(record: object): RowPull | null {
  let pull = read.get(record);
  if (pull === undefined) {
    const { current, badge } = chatPulls(record);
    pull = current && badge ? { number: current.ref.number, state: badge.state, others: badge.others } : null;
    read.set(record, pull);
  }
  return pull;
}

/** From the chats' rows in the engine's list: by chat id, only those that have one. */
export function rowPulls(records: Readonly<Record<string, object>>): Record<string, RowPull> {
  return Object.fromEntries(
    Object.entries(records).flatMap(([id, record]): [string, RowPull][] => {
      const pull = rowPull(record);
      return pull ? [[id, pull]] : [];
    }),
  );
}
