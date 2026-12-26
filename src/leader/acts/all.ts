import { actMessages } from "./messages";
import { Refused, type Run } from "./run";
import { approve, message, reply } from "./talk";

/** Every act there is: one named here by nothing is refused. */
export const runAct: Run = (asked, asking) => {
  switch (asked.act) {
    case "message":
      return message(asked.args, asking);
    case "approve":
      return approve(asked.args, asking);
    case "reply":
      return reply(asked.args, asking);
    default:
      return Promise.reject(new Refused(actMessages.failed));
  }
};
