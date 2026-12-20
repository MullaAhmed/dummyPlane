import { describe, expect, it } from "vitest";
import { nextName, nextPantheon, PANTHEONS, pantheonById, pantheonOfName, pantheonOfNames } from "./names";

/** Each set's first sixteen, in the order agents have taken them since the sets were made. */
const FIRST = {
  dc: "Batman Superman Aquaman Flash Cyborg Robin Batgirl Nightwing Zatanna Raven Starfire Shazam Supergirl Hawkgirl Catwoman Joker",
  marvel: "Thor Hulk Loki Wolverine Storm Rogue Cyclops Ironman Deadpool Vision Groot Gamora Daredevil Hawkeye Wanda Spiderman",
  "throne-of-glass": "Celaena Aelin Rowan Dorian Chaol Manon Nehemia Lysandra Aedion Elide Fenrys Lorcan Yrene Nesryn Kaltain Abraxos",
  "star-wars": "Luke Leia Han Yoda Chewbacca Anakin Ahsoka Padme Kenobi Rey Finn Lando Mando Grogu Maul Vader",
  "lord-of-the-rings": "Frodo Samwise Gandalf Aragorn Legolas Gimli Boromir Faramir Galadriel Elrond Arwen Eowyn Theoden Bilbo Pippin Eomer",
};

/** How many letters apart two names are (a swap of neighbours counting as one). */
function apart(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

describe("pantheons", () => {
  it("has 5 pantheons of 40 names, their first 16 as before", () => {
    expect(PANTHEONS.map((p) => p.id)).toEqual(["dc", "marvel", "throne-of-glass", "star-wars", "lord-of-the-rings"]);
    for (const pantheon of PANTHEONS) {
      expect(pantheon.names).toHaveLength(40);
      expect(pantheon.names.slice(0, 16)).toEqual(FIRST[pantheon.id].split(" "));
      // One word of letters: typed after `@`, quoted in a command line, used as a folder name.
      for (const name of pantheon.names) expect(name).toMatch(/^[A-Za-z]+$/);
    }
  });

  it("holds no name twice, in one set or two", () => {
    const all = PANTHEONS.flatMap((p) => p.names.map((n) => n.toLowerCase()));
    expect(new Set(all).size).toBe(all.length);
  });

  it("adds no name that reads as another: three letters apart at least, and neither the start of the other", () => {
    const all = PANTHEONS.flatMap((p) => p.names.map((n) => n.toLowerCase()));
    const added = PANTHEONS.flatMap((p) => p.names.slice(16).map((n) => n.toLowerCase()));
    const near = added.flatMap((name) => all.filter((other) => other !== name && (apart(name, other) < 3 || other.startsWith(name) || name.startsWith(other))).map((other) => `${name} ~ ${other}`));
    expect(near).toEqual([]);
  });

  it("gives no agent the name of the `@all` target", () => {
    for (const pantheon of PANTHEONS) expect(pantheon.names.map((n) => n.toLowerCase())).not.toContain("all");
  });
});

describe("pantheonById", () => {
  it("finds a pantheon by its id", () => {
    expect(pantheonById("marvel").id).toBe("marvel");
  });

  it("reads an old mythology as one of today's pantheons, each old one apart from the next", () => {
    expect(pantheonById("egyptian").id).toBe("dc");
    expect(pantheonById("greek").id).toBe("marvel");
    expect(pantheonById("norse").id).toBe("throne-of-glass");
  });

  it("falls back to the first pantheon for an unknown id, or none", () => {
    expect(pantheonById("atlantean").id).toBe("dc");
    expect(pantheonById("constructor").id).toBe("dc");
    expect(pantheonById(null).id).toBe("dc");
    expect(pantheonById(undefined).id).toBe("dc");
  });
});

describe("nextPantheon", () => {
  it("takes the first pantheon not used in the workspace, then starts over", () => {
    expect(nextPantheon([])).toBe("dc");
    expect(nextPantheon(["dc", null, undefined])).toBe("marvel");
    expect(nextPantheon(PANTHEONS.map((p) => p.id))).toBe("dc");
  });

  it("counts an old mythology as the pantheon it reads as", () => {
    expect(nextPantheon(["egyptian"])).toBe("marvel");
    expect(nextPantheon(["egyptian", "greek"])).toBe("throne-of-glass");
  });
});

describe("nextName", () => {
  it("takes the first free name, ignoring case", () => {
    expect(nextName("dc", [])).toBe("Batman");
    expect(nextName("dc", ["batman", "Aquaman"])).toBe("Superman");
    expect(nextName("marvel", [])).toBe("Thor");
    expect(nextName("throne-of-glass", [])).toBe("Celaena");
  });

  it("takes its own set's next name, however many of it are in use", () => {
    const dc = PANTHEONS[0].names;
    expect(nextName("dc", dc.slice(0, 16))).toBe(dc[16]);
    expect(nextName("dc", dc.slice(0, 39))).toBe(dc[39]);
    // Another set's agents on the canvas change nothing.
    expect(nextName("throne-of-glass", [...dc, "Celaena"])).toBe("Aelin");
  });

  it("numbers its own names once all are in use, never another set's (\"Marvel 2\" held Throne of Glass names)", () => {
    for (const pantheon of PANTHEONS) {
      expect(nextName(pantheon.id, pantheon.names)).toBe(`${pantheon.names[0]} 2`);
    }
  });

  it("does not name an agent after a numbered one still there, nor the other way round", () => {
    expect(nextName("dc", ["Batman 2"])).toBe("Superman");
    expect(nextName("dc", ["Batman 2", "Superman 3"])).toBe("Aquaman");
  });

  it("adds 2, then 3, once every name of the set is taken", () => {
    const dc = PANTHEONS[0].names;
    expect(nextName("dc", [...dc, "Batman 2"])).toBe("Superman 2");
    expect(nextName("dc", [...dc, ...dc.map((n) => `${n} 2`)])).toBe("Batman 3");
  });

  it("falls back to the first pantheon for an unknown id", () => {
    expect(nextName("atlantean", [])).toBe("Batman");
  });

  it("draws from the pantheon an old mythology reads as", () => {
    expect(nextName("greek", [])).toBe("Thor");
  });
});

describe("the set a group of named agents is named after", () => {
  it("finds a name's set by its first word, in any case, and none for a name no set holds", () => {
    expect(pantheonOfName("Thor")).toBe("marvel");
    expect(pantheonOfName("thor 2")).toBe("marvel");
    expect(pantheonOfName("Celaena")).toBe("throne-of-glass");
    expect(pantheonOfName("Builder")).toBeNull();
  });

  it("takes the set most names come from, the first one's on a tie, and none when no name is a set's", () => {
    expect(pantheonOfNames(["Flash", "Cyborg", "Aquaman", "Rowan"])).toBe("dc");
    expect(pantheonOfNames(["Rowan", "Thor", "Hulk"])).toBe("marvel");
    expect(pantheonOfNames(["Rowan", "Thor"])).toBe("throne-of-glass");
    expect(pantheonOfNames(["Builder", "Thor"])).toBe("marvel");
    expect(pantheonOfNames(["Builder"])).toBeNull();
    expect(pantheonOfNames([])).toBeNull();
  });
});
