import { close, restart } from "./life";
import { goAhead, land } from "./fleets";
import { launch } from "./launch";
import { actMessages } from "./messages";
import { Refused, type Run } from "./run";
import { setting } from "./setting";
import { approve, message, reply } from "./talk";
import { pause, resume, stop } from "./work";

/** Every act there is: one named here by nothing is refused. */
export const runAct: Run = (asked, asking) => {
  switch (asked.act) {
    case "message":
      return message(asked.args, asking);
    case "approve":
      return approve(asked.args, asking);
    case "reply":
      return reply(asked.args, asking);
    case "stop":
      return stop(asked.args, asking);
    case "pause":
      return pause(asked.args, asking);
    case "resume":
      return resume(asked.args, asking);
    case "restart":
      return restart(asked.args, asking);
    case "close":
      return close(asked.args, asking);
    case "launch":
      return launch(asked.args, asking);
    case "goAhead":
      return goAhead(asked.args, asking);
    case "land":
      return land(asked.args, asking);
    case "setting":
      return setting(asked.args, asking);
    default:
      return Promise.reject(new Refused(actMessages.failed));
  }
};
