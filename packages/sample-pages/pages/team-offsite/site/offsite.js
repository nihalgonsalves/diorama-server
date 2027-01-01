const places = [
  {
    id: "berlin",
    name: "Berlin",
    about: "Big skies, late breakfasts and an airport you can cycle across",
    days: ["Walk the canal", "Plan, then Tempelhofer Feld", "Long breakfast"], // typos:disable-line
    route: { line: "M50 28H110L122 14H178L190 28H250", stops: [28, 14, 28] },
    temperature: { low: 8, high: 19 },
  },
  {
    id: "goa",
    name: "Goa",
    about: "Slow mornings, warm sea and fish curry for lunch",
    days: ["Walk around Fontainhas", "Plan, then the beach", "Long breakfast"],
    route: {
      line: "M50 20q12.5-20 25 0t25 0 25 0 25 0 25 0 25 0 25 0 25 0",
      stops: [20, 20, 20],
    },
    temperature: { low: 27, high: 33 },
  },
  {
    id: "new-york",
    name: "New York",
    about: "A new neighbourhood at every subway stop",
    days: ["Walk the High Line", "Plan, then cycle the waterfront", "Bagels"],
    route: { line: "M50 20H250", stops: [20, 20, 20] },
    temperature: { low: 11, high: 21 },
  },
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

const withColor = (created, { id }) => {
  created.style.setProperty("--color", `var(--${id})`);
  return created;
};

// Inline, because an image doesn't follow the page's color-scheme in every browser.
const loadScene = async ({ id }) => {
  const response = await fetch(`scenes/${id}.svg`);
  if (response.ok) scenes.get(id).innerHTML = await response.text();
};

const scenes = new Map(places.map(({ id }) => [id, element("div", { className: "scene" })]));
byId("picture").append(...scenes.values());

const rows = new Map(
  places.map(({ id, name, about }) => {
    const radio = element("input", { type: "radio", name: "place", value: id, disabled: true });
    const votes = element("span", { className: "votes", ariaHidden: "true" });
    const spoken = element("span", { className: "spoken" });
    byId("places").append(
      element(
        "label",
        { className: "place" },
        radio,
        element("img", { src: `icons/${id}.svg`, alt: "" }),
        element(
          "span",
          {},
          element("span", { className: "name", textContent: name }),
          element("span", { className: "about", textContent: about }),
        ),
        votes,
        spoken,
      ),
    );
    return [id, { radio, votes, spoken }];
  }),
);

const warmest = Math.max(...places.map(({ temperature }) => temperature.high));
byId("temperatures").append(
  ...places.map((place) => {
    const { low, high } = place.temperature;
    const bar = element("span", {});
    bar.style.left = `${(100 * low) / warmest}%`;
    bar.style.width = `${(100 * (high - low)) / warmest}%`;
    return withColor(
      element(
        "li",
        {},
        element("span", { textContent: place.name }),
        element("span", { className: "track", ariaHidden: "true" }, bar),
        element("span", { textContent: `${low}° to ${high}°` }),
      ),
      place,
    );
  }),
);

let shownPlace;
const showPlace = (place) => {
  if (place === shownPlace) return;
  shownPlace = place;
  for (const [id, scene] of scenes) scene.classList.toggle("shown", id === place.id);
  byId("picture").ariaLabel = `Illustration of ${place.name}`;
  byId("destination").textContent = place.name;
  byId("line").setAttribute("d", place.route.line);
  byId("line").style.stroke = `var(--${place.id})`;
  byId("days").replaceChildren(
    ...place.days.map((plan, index) => {
      const day = element(
        "li",
        {},
        element("time", {
          dateTime: `2027-05-0${7 + index}`,
          textContent: ["Friday", "Saturday", "Sunday"][index],
        }),
        " ",
        plan,
      );
      day.style.setProperty("--stop", place.route.stops[index]);
      return withColor(day, place);
    }),
  );
};

const names = new Intl.ListFormat("en");
const countOf = (votes) => `${votes} ${votes === 1 ? "vote" : "votes"}`;
const firstLetter = (name) => [...new Intl.Segmenter().segment(name)][0]?.segment ?? "?";

const showVotes = (votes, myId) => {
  const results = places.map((place) => ({
    place,
    voters: votes
      .filter(({ data }) => data.place === place.id)
      .map(({ id, createdBy }) =>
        id === myId
          ? { isMine: true, name: "You" }
          : { isMine: false, name: createdBy.name ?? "Someone without a name" },
      ),
  }));
  for (const { place, voters } of results) {
    const row = rows.get(place.id);
    row.radio.checked = voters.some(({ isMine }) => isMine);
    row.votes.replaceChildren(
      ...voters.map(({ isMine, name }) =>
        element("span", {
          className: isMine ? "voter mine" : "voter",
          title: name,
          textContent: isMine ? "Me" : firstLetter(name),
        }),
      ),
    );
    row.spoken.textContent = voters.length
      ? `${countOf(voters.length)}: ${names.format(voters.map(({ name }) => name))}`
      : countOf(0);
  }

  const most = Math.max(...results.map(({ voters }) => voters.length));
  const leaders = results.filter(({ voters }) => voters.length === most);
  const isMine = ({ voters }) => voters.some((voter) => voter.isMine);
  const shown = leaders.find(isMine) ?? leaders[0];
  showPlace(shown.place);
  if (most === 0) {
    byId("leader").textContent = "No votes yet";
  } else if (leaders.length === 1) {
    byId("leader").textContent = `${shown.place.name} leads with ${countOf(most)}`;
  } else {
    const level = names.format(leaders.map(({ place }) => place.name));
    byId("leader").textContent = `${level} are level`;
  }
};

const connect = async () => {
  try {
    const data = await diorama.use("data");
    if (data === null) say("Voting needs page data, which isn't offered here.");
    return data;
  } catch {
    say("The votes can't be reached. Reload to try again.");
    return null;
  }
};

const startVoting = (db) => {
  const myId = db.user.id;
  const myVote = db.doc(`votes/${myId}`);
  let votes = [];
  let isIncomplete = false;
  let latestChoice;
  let previousWrite = Promise.resolve();

  const show = () => {
    const others = votes.filter(({ id }) => id !== myId);
    const mine = votes.filter(({ id }) => id === myId);
    const chosen = latestChoice?.place ? [{ id: myId, data: latestChoice }] : [];
    const current = [...others, ...(latestChoice === undefined ? mine : chosen)];
    showVotes(current, myId);
    if (isIncomplete) byId("leader").append(` (only the first ${votes.length} votes are counted)`);
    byId("withdraw").hidden = !current.some(({ id }) => id === myId);
  };

  const dropConfirmedChoice = () => {
    const saved = votes.find(({ id }) => id === myId);
    const isConfirmed =
      saved === undefined
        ? latestChoice?.place === null && latestChoice.version !== undefined
        : saved.version >= latestChoice?.version;
    if (isConfirmed) latestChoice = undefined;
  };

  const writeVote = async (place) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const { version } = await myVote.get();
      try {
        if (place !== null) return await myVote.set({ place }, { ifVersion: version });
        return version === null ? { version: 0 } : await myVote.delete({ ifVersion: version });
      } catch (error) {
        if (error.code !== "conflict") throw error;
      }
    }
    throw new Error("The vote kept changing in another window");
  };

  const vote = async (place, savedMessage) => {
    const choice = { place };
    latestChoice = choice;
    say("");
    show();
    const write = previousWrite.then(async () =>
      latestChoice === choice ? writeVote(place) : undefined,
    );
    previousWrite = write.catch(() => {});
    try {
      const written = await write;
      if (latestChoice !== choice) return;
      choice.version = written.version;
      dropConfirmedChoice();
      say(savedMessage);
    } catch {
      if (latestChoice !== choice) return;
      latestChoice = undefined;
      say("Your vote wasn't saved. Try again.");
    }
    show();
  };

  for (const { id, name } of places) {
    const { radio } = rows.get(id);
    radio.disabled = false;
    radio.addEventListener("change", () => vote(id, `You voted for ${name}.`));
  }
  byId("withdraw").addEventListener("click", () => vote(null, "Your vote is withdrawn."));

  db.collection("votes").onSnapshot(
    ({ docs, hasMore }) => {
      votes = docs;
      isIncomplete = hasMore;
      dropConfirmedChoice();
      show();
      byId("leader").hidden = false;
    },
    () => say("Live votes stopped. Reload to see the latest."),
  );
};

showVotes([]);
for (const place of places) loadScene(place).catch(() => {});
const db = await connect();
if (db !== null) startVoting(db);
