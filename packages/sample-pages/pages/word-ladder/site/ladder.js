import { words } from "./words.js";

const puzzles = [
  ["cold", "warm"],
  ["head", "tail"],
  ["lead", "gold"],
  ["hide", "seek"],
  ["boat", "ship"],
  ["hand", "foot"],
  ["wood", "fire"],
  ["rain", "snow"],
  ["dusk", "dawn"],
  ["work", "play"],
  ["milk", "wine"],
  ["lost", "find"],
];

const byId = (id) => document.getElementById(id);
const say = (text) => {
  byId("status").textContent = text;
};
const element = (tag, properties, ...children) => {
  const created = Object.assign(document.createElement(tag), properties);
  created.append(...children);
  return created;
};
const upper = (word) => word.toUpperCase();
const countOf = (steps) => `${steps} ${steps === 1 ? "step" : "steps"}`;

const changedLetters = (word, other) => [...word].filter((letter, i) => letter !== other[i]).length;

const fewestSteps = (from, to) => {
  const left = new Set(words);
  let reached = [from];
  for (let steps = 0; reached.length > 0; steps++) {
    if (reached.includes(to)) return steps;
    for (const word of reached) left.delete(word);
    reached = [...left].filter((word) =>
      reached.some((earlier) => changedLetters(word, earlier) === 1),
    );
  }
  throw new Error(`No ladder from ${from} to ${to}`);
};

const now = new Date();
const day = Math.floor(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000);
const [start, target] = puzzles[day % puzzles.length];
const fewest = fewestSteps(start, target);

let climbed = [start];
let fewestClimbed;
let results;

const rung = (word, className, earlier) =>
  element(
    "li",
    {},
    element("span", { className: "spoken", textContent: upper(word) }),
    element(
      "div",
      { className: `rung ${className}`, ariaHidden: "true" },
      ...[...word].map((letter, i) =>
        element("span", {
          className: earlier !== undefined && letter !== earlier[i] ? "changed" : "",
          textContent: letter,
        }),
      ),
    ),
  );

const render = () => {
  const isSolved = climbed.at(-1) === target;
  byId("ladder").replaceChildren(
    ...climbed.map((word, i) =>
      rung(word, i === 0 ? "start" : word === target ? "reached" : "", climbed[i - 1]),
    ),
    ...(isSolved ? [] : [rung(target, "target")]),
  );
  byId("climb").hidden = isSolved;
  byId("again").hidden = !isSolved;
  byId("undo").disabled = climbed.length === 1;
};

const problemWith = (word) => {
  const last = climbed.at(-1);
  if (!/^[a-z]{4}$/.test(word)) return "Use four letters.";
  if (changedLetters(word, last) !== 1) return `Change exactly one letter of ${upper(last)}.`;
  if (!words.has(word)) return `${upper(word)} isn’t in the word list.`;
  if (climbed.includes(word)) return `You’ve already used ${upper(word)}.`;
  return undefined;
};

byId("climb").addEventListener("submit", (event) => {
  event.preventDefault();
  const word = byId("word").value.trim().toLowerCase();
  const problem = problemWith(word);
  if (problem !== undefined) {
    say(problem);
    byId("word").select();
    return;
  }
  climbed.push(word);
  byId("word").value = "";
  render();
  if (word !== target) {
    say("");
    return;
  }
  const steps = climbed.length - 1;
  say(
    steps === fewest
      ? `You made it in ${countOf(steps)}, the fewest possible!`
      : `You made it in ${countOf(steps)}. It can be done in ${fewest}.`,
  );
  byId("again").focus();
  fewestClimbed = Math.min(steps, fewestClimbed ?? steps);
  results?.save(fewestClimbed);
});
byId("undo").addEventListener("click", () => {
  climbed.pop();
  say("");
  render();
  byId("word").focus();
});
byId("again").addEventListener("click", () => {
  climbed = [start];
  say("");
  render();
  byId("word").focus();
});

const shareResults = (db) => {
  const mine = db.doc(`results/${db.user.id}`);
  db.collection("results")
    .where("day", "==", day)
    .orderBy("steps")
    .limit(20)
    .onSnapshot(
      ({ docs, hasMore }) => {
        byId("results").hidden = docs.length === 0;
        byId("more").hidden = !hasMore;
        byId("climbers").replaceChildren(
          ...docs.map(({ id, data, createdBy }) =>
            element(
              "li",
              {},
              id === db.user.id ? "You" : (createdBy.name ?? "Someone without a name"),
              element("span", { textContent: countOf(data.steps) }),
            ),
          ),
        );
      },
      () => say("Live results stopped. Reload to see the latest."),
    );
  return {
    save: async (steps) => {
      try {
        const { data, version } = await mine.get();
        if (data?.day === day && data.steps <= steps) return;
        await mine.set({ day, steps }, { ifVersion: version });
      } catch {
        byId("status").append(" Your result wasn’t saved.");
      }
    },
  };
};

byId("goal").textContent =
  `Climb from ${upper(start)} to ${upper(target)}, changing one letter at a time.`;
render();
const db = await diorama.use("data").catch(() => null);
if (db === null) byId("offline").hidden = false;
else {
  results = shareResults(db);
  if (fewestClimbed !== undefined) results.save(fewestClimbed);
}
