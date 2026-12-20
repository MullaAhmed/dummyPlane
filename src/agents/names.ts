import { messages } from "@/i18n";
import { agentsMessages } from "./messages";

/**
 * A pantheon is a themed set of names (DC, Marvel…): each group draws its
 * agents' names from its own, and no other. The first ones were mythologies.
 */
export type PantheonId = "dc" | "marvel" | "throne-of-glass" | "star-wars" | "lord-of-the-rings";

export interface Pantheon {
  id: PantheonId;
  label: string;
  /** One word each, letters only: a name is typed after `@`, quoted in a command line and used as a folder name. */
  names: readonly string[];
}

export const PANTHEONS: readonly Pantheon[] = [
  {
    id: "dc",
    get label() {
      return messages(agentsMessages).pantheons.dc;
    },
    names: ["Batman", "Superman", "Aquaman", "Flash", "Cyborg", "Robin", "Batgirl", "Nightwing", "Zatanna", "Raven", "Starfire", "Shazam", "Supergirl", "Hawkgirl", "Catwoman", "Joker", "Wonderwoman", "Alfred", "Harley", "Constantine", "Deathstroke", "Darkseid", "Riddler", "Brainiac", "Sinestro", "Bizarro", "Oliver", "Firestorm", "Azrael", "Hippolyta", "Clayface", "Etrigan", "Steppenwolf", "Barbara", "Talia", "Blackfire", "Metallo", "Bluebeetle", "Beastboy", "Deadshot"],
  },
  {
    id: "marvel",
    get label() {
      return messages(agentsMessages).pantheons.marvel;
    },
    names: ["Thor", "Hulk", "Loki", "Wolverine", "Storm", "Rogue", "Cyclops", "Ironman", "Deadpool", "Vision", "Groot", "Gamora", "Daredevil", "Hawkeye", "Wanda", "Spiderman", "Thanos", "Ultron", "Magneto", "Quicksilver", "Heimdall", "Frigga", "Drax", "Moonknight", "Okoye", "Elektra", "Nightcrawler", "Psylocke", "Jarvis", "Sersi", "Juggernaut", "Medusa", "Valkyrie", "Galactus", "Mephisto", "Cerebro", "Kamala", "Rhodey", "Dormammu", "Sabretooth"],
  },
  {
    id: "throne-of-glass",
    get label() {
      return messages(agentsMessages).pantheons["throne-of-glass"];
    },
    names: ["Celaena", "Aelin", "Rowan", "Dorian", "Chaol", "Manon", "Nehemia", "Lysandra", "Aedion", "Elide", "Fenrys", "Lorcan", "Yrene", "Nesryn", "Kaltain", "Abraxos", "Arobynn", "Perrington", "Maeve", "Georgina", "Sartaq", "Malakai", "Vaughan", "Connall", "Petrah", "Asterin", "Iskra", "Borte", "Falkan", "Ansel", "Ilias", "Darrow", "Hafiza", "Endymion", "Brannon", "Evangeline", "Arghun", "Ghislaine", "Blackbeak", "Murtaugh"],
  },
  {
    id: "star-wars",
    get label() {
      return messages(agentsMessages).pantheons["star-wars"];
    },
    names: ["Luke", "Leia", "Han", "Yoda", "Chewbacca", "Anakin", "Ahsoka", "Padme", "Kenobi", "Rey", "Finn", "Lando", "Mando", "Grogu", "Maul", "Vader", "Palpatine", "Dooku", "Tarkin", "Cassian", "Thrawn", "Sabine", "Ezra", "Yaddle", "Ackbar", "Mothma", "Aayla", "Quigon", "Greedo", "Jabba", "Phasma", "Snoke", "Bossk", "Gideon", "Ventress", "Wicket", "Chirrut", "Krennic", "Threepio", "Artoo"],
  },
  {
    id: "lord-of-the-rings",
    get label() {
      return messages(agentsMessages).pantheons["lord-of-the-rings"];
    },
    names: ["Frodo", "Samwise", "Gandalf", "Aragorn", "Legolas", "Gimli", "Boromir", "Faramir", "Galadriel", "Elrond", "Arwen", "Eowyn", "Theoden", "Bilbo", "Pippin", "Eomer", "Sauron", "Eldarion", "Gollum", "Treebeard", "Radagast", "Lobelia", "Ungoliant", "Beorn", "Imrahil", "Thranduil", "Fingolfin", "Haldir", "Celeborn", "Glorfindel", "Denethor", "Shelob", "Isildur", "Elendil", "Luthien", "Gothmog", "Feanor", "Morgoth", "Goldberry", "Cirdan"],
  },
];

/**
 * The mythologies of the first versions are still saved in old workspaces and
 * groups. Each reads as one of the sets above, spread so that groups which had
 * their own set keep a set of their own.
 */
const LEGACY_SETS: ReadonlyMap<string, PantheonId> = new Map<string, PantheonId>([
  ["egyptian", "dc"],
  ["greek", "marvel"],
  ["norse", "throne-of-glass"],
  ["japanese", "star-wars"],
  ["celtic", "lord-of-the-rings"],
  ["hindu", "dc"],
  ["aztec", "marvel"],
  ["mesopotamian", "throne-of-glass"],
  ["slavic", "star-wars"],
  ["chinese", "lord-of-the-rings"],
  ["roman", "dc"],
  ["yoruba", "marvel"],
]);

/** The set an id stands for: a legacy mythology maps to one of today's sets, any other unknown id to the first. */
export function pantheonById(id: string | null | undefined): Pantheon {
  const wanted = id ? (LEGACY_SETS.get(id) ?? id) : undefined;
  return PANTHEONS.find((p) => p.id === wanted) ?? PANTHEONS[0];
}

/** The first set not used in the workspace; once all are, the first one again. */
export function nextPantheon(used: readonly (string | null | undefined)[]): PantheonId {
  const taken = new Set(used.filter(Boolean).map((id) => pantheonById(id).id));
  return (PANTHEONS.find((p) => !taken.has(p.id)) ?? PANTHEONS[0]).id;
}

/**
 * A name's first word: "Batman 2" is "batman" too. An agent named by the same word as another reads as the same agent
 * (a report, a `message_agent`, an `@`), so the numbered ones count against the plain name as it does against them.
 */
const stem = (name: string) => name.replace(/\s+\d+$/, "").toLowerCase();

/** The set a name comes from, by its first word ("Thor 2" is Marvel's); null for a name no set holds (one the user gave). */
export function pantheonOfName(name: string): PantheonId | null {
  const word = stem(name.trim());
  return PANTHEONS.find((p) => p.names.some((n) => n.toLowerCase() === word))?.id ?? null;
}

/**
 * The set most of `names` come from, in their order the first one's on a tie: what a group made round agents that
 * already have names is named after, so that its title and their names agree. Null when none of them comes from a set.
 */
export function pantheonOfNames(names: readonly string[]): PantheonId | null {
  const counts = new Map<PantheonId, number>();
  for (const name of names) {
    const id = pantheonOfName(name);
    if (id) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  // A Map keeps the order its keys came in: on a tie, the set of the first name stays.
  let best: PantheonId | null = null;
  for (const [id, count] of counts) if (best === null || count > counts.get(best)!) best = id;
  return best;
}

/**
 * The first name of the set that nobody has (`taken`: the agents alive or on the canvas in the project, and the
 * members of its running missions). Once the whole set is in use, "Batman 2", "Superman 2"…: never another set's
 * name, so that a group's names agree with its own.
 */
export function nextName(pantheon: string, taken: readonly string[]): string {
  const own = pantheonById(pantheon);
  const used = new Set(taken.map((name) => name.toLowerCase()));
  const stems = new Set(taken.map(stem));
  const first = own.names.find((name) => !stems.has(name.toLowerCase()));
  if (first) return first;
  for (let round = 2; ; round++) {
    for (const name of own.names) {
      const candidate = `${name} ${round}`;
      if (!used.has(candidate.toLowerCase())) return candidate;
    }
  }
}
