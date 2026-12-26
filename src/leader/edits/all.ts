import { Refused } from "../acts/run";
import { cardAdd, cardEdit, cardGone, cardIssue, cardMove, columnAdd, columnGone, columnMove, columnName, note, noteGone, noteText, undo } from "./board";
import { draw, erase, group, nameGroup, place, ungroup } from "./canvas";
import { editMessages } from "./messages";
import type { EditDone } from "./run";

/** Every change a browser can make: one named here by nothing is refused. */
export const runEdit: EditDone = ({ edit, args }, editing) => {
  switch (edit) {
    case "place":
      return place(args, editing);
    case "draw":
      return draw(args, editing);
    case "erase":
      return erase(args, editing);
    case "group":
      return group(args, editing);
    case "ungroup":
      return ungroup(args, editing);
    case "nameGroup":
      return nameGroup(args, editing);
    case "note":
      return note(args);
    case "noteText":
      return noteText(args, editing);
    case "noteGone":
      return noteGone(args, editing);
    case "cardAdd":
      return cardAdd(args);
    case "cardEdit":
      return cardEdit(args, editing);
    case "cardMove":
      return cardMove(args, editing);
    case "cardGone":
      return cardGone(args, editing);
    case "cardIssue":
      return cardIssue(args);
    case "columnAdd":
      return columnAdd(args);
    case "columnName":
      return columnName(args);
    case "columnMove":
      return columnMove(args);
    case "columnGone":
      return columnGone(args, editing);
    case "undo":
      return undo(args, editing);
    default:
      throw new Refused(editMessages.failed);
  }
};
