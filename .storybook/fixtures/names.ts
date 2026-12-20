/*
 * The only names a story uses. Never a real company, a client or another project of the user: example-project,
 * dummyPlane and example-index for projects, these agents for agents.
 */

export const PROJECT_ID = "p-example";
export const WORKSPACE_ID = "w1";
export const EXAMPLE_FOLDER = "D:/Projects/example-project";

export const PROJECT_NAMES = ["example-project", "dummyPlane", "example-index"] as const;
export const AGENT_NAMES = ["Hulk", "Thor", "Wanda", "Rogue", "Storm", "Nehemia", "Loki", "Sif"] as const;

/** A long name, task or message: for the stories that check what truncates and what wraps. */
export const LONG_TEXT =
  "Rework the sign-in flow end to end: the email and password endpoints, the session cookie, the page and its errors, then an end-to-end test that signs in, signs out and signs in again";
