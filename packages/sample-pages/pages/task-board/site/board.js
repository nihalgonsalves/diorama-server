const columns = { todo: "To do", doing: "Doing", done: "Done" };
const shownTasks = 200;
const writesPerBatch = 50;

const board = document.getElementById("board");
const form = document.getElementById("add");
const input = document.getElementById("title");
const clearButton = document.getElementById("clear");
const say = (text) => {
  document.getElementById("status").textContent = text;
};

const problems = {
  conflict: "Someone else changed that first. This is the latest.",
  forbidden: "You can't change this board.",
  "rate-limited": "That was a lot of changes at once. Wait a moment, then try again.",
  "quota-exceeded": "This board is full. Clear some done tasks first.",
};
const sayProblem = ({ code }) => say(problems[code] ?? "That wasn't saved. Try again.");

const connect = async () => {
  try {
    const data = await diorama.use("data");
    if (data === null) say("This board needs page data, which isn't offered here.");
    return data;
  } catch {
    say("The board can't be reached. Reload to try again.");
    return null;
  }
};

const element = (tag, properties, ...children) => {
  const created = Object.assign(document.createElement(tag), properties);
  created.append(...children);
  return created;
};

const db = await connect();
if (db !== null) {
  const canEdit = ["editor", "owner"].includes(db.user.role);
  const tasks = db.collection("tasks");
  let shown = [];
  let people = new Map();
  const unconfirmedChanges = new Map();
  const cards = new Map();

  const nameOf = (id) => (people.has(id) ? (people.get(id) ?? "Someone") : "Someone else");

  const currentTasks = () =>
    shown.map(({ id, version, data }) => {
      const change = unconfirmedChanges.get(id);
      return { ...data, ...change?.fields, id, version: Math.max(version, change?.version ?? 0) };
    });

  const dropConfirmedChanges = () => {
    const versions = new Map(shown.map(({ id, version }) => [id, version]));
    for (const [id, change] of unconfirmedChanges) {
      if (!versions.has(id) || versions.get(id) >= change.version) unconfirmedChanges.delete(id);
    }
  };

  const updateTask = async (id, fields) => {
    const earlier = unconfirmedChanges.get(id);
    const write = async () => {
      const earlierVersion = (await earlier?.written) ?? 0;
      const shownVersion = shown.find((task) => task.id === id)?.version ?? 0;
      const ifVersion = Math.max(earlierVersion, shownVersion);
      const { version } = await tasks.doc(id).update(fields, { ifVersion });
      return version;
    };
    const change = { fields: { ...earlier?.fields, ...fields }, written: write() };
    unconfirmedChanges.set(id, change);
    say("");
    render();
    try {
      change.version = await change.written;
      dropConfirmedChanges();
    } catch (error) {
      if (unconfirmedChanges.get(id) === change) unconfirmedChanges.delete(id);
      sayProblem(error);
    }
    render();
  };

  const picker = (task, { name, label, value, options, toField }) => {
    const select = element(
      "select",
      { id: `${name}-${task.id}`, ariaLabel: `${label} of ${task.title}` },
      ...options.map(([id, text]) => new Option(text, id, false, id === value)),
    );
    select.addEventListener("change", () => updateTask(task.id, { [name]: toField(select.value) }));
    return select;
  };

  const createCard = (task) => {
    const assignees = new Set([...people.keys(), ...(task.assignee ? [task.assignee] : [])]);
    const details = canEdit
      ? element(
          "div",
          {},
          picker(task, {
            name: "status",
            label: "Status",
            value: task.status,
            options: Object.entries(columns),
            toField: (status) => status,
          }),
          picker(task, {
            name: "assignee",
            label: "Assignee",
            value: task.assignee ?? "",
            options: [["", "Nobody"], ...[...assignees].map((id) => [id, nameOf(id)])],
            toField: (id) => id || null,
          }),
        )
      : element("p", {
          className: "assignee",
          textContent: task.assignee ? nameOf(task.assignee) : "Nobody yet",
        });
    return element("li", {}, element("p", { textContent: task.title }), details);
  };

  const cardFor = ({ version, ...task }) => {
    const content = JSON.stringify([task, [...people]]);
    if (cards.get(task.id)?.content !== content) {
      cards.set(task.id, { content, item: createCard(task) });
    }
    return cards.get(task.id).item;
  };

  const lists = Object.entries(columns).map(([status, name]) => {
    const heading = element("h2", {});
    const empty = element("p", { className: "empty", textContent: "No tasks" });
    const list = element("ul", {});
    board.append(element("section", { id: status, ariaLabel: name }, heading, empty, list));
    return { status, name, heading, empty, list };
  });

  /** Leaves the items that stay where they are, because moving one closes its open menu. */
  const showItems = (list, items) => {
    for (const child of [...list.children]) {
      if (!items.includes(child)) child.remove();
    }
    for (const [index, item] of items.entries()) {
      if (list.children[index] !== item) list.insertBefore(item, list.children[index] ?? null);
    }
  };

  const render = () => {
    const focused = document.activeElement?.id;
    const current = currentTasks();
    for (const { status, name, heading, empty, list } of lists) {
      const items = current.filter((task) => task.status === status).map(cardFor);
      heading.textContent = `${name} (${items.length})`;
      empty.hidden = items.length > 0;
      showItems(list, items);
    }
    clearButton.hidden = !canEdit || !current.some(({ status }) => status === "done");
    if (focused) document.getElementById(focused)?.focus();
  };

  const stopped = () => say("Live updates stopped. Reload to see the latest.");
  tasks
    .orderBy("$createdAt")
    .limit(shownTasks)
    .onSnapshot(({ docs, hasMore }) => {
      shown = docs;
      document.getElementById("more").hidden = !hasMore;
      dropConfirmedChanges();
      render();
    }, stopped);
  db.collection("people").onSnapshot(({ docs }) => {
    people = new Map(docs.map(({ id, createdBy }) => [id, createdBy.name]));
    render();
  }, stopped);

  clearButton.addEventListener("click", async () => {
    clearButton.disabled = true;
    await Promise.allSettled([...unconfirmedChanges.values()].map(({ written }) => written));
    const done = currentTasks().filter(({ status }) => status === "done");
    const batch = db.batch();
    for (const { id, version } of done.slice(0, writesPerBatch))
      batch.delete(tasks.doc(id), { ifVersion: version });
    if (done.length > 0) {
      await batch.commit().then(() => say("Cleared the done tasks."), sayProblem);
    }
    clearButton.disabled = false;
  });

  const offerAsAssignee = async () => {
    const me = db.doc(`people/${db.user.id}`);
    if (!(await me.get()).exists) await me.set({}, { ifVersion: null });
  };

  const startEditing = async () => {
    const draft = db.doc(`data/users/${db.user.id}/draft`);
    const saved = await draft.get().catch(() => undefined);
    let savedTitle = saved?.data?.title ?? "";
    if (input.value === "") input.value = savedTitle;

    const saveDraft = async () => {
      if (input.value === savedTitle) return;
      const title = input.value;
      const { version } = await draft.get();
      await draft.set({ title }, { ifVersion: version });
      savedTitle = title;
    };
    diorama.onteardown = saveDraft;
    addEventListener("beforeunload", (event) => {
      if (input.value !== "" && input.value !== savedTitle) event.preventDefault();
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const title = input.value.trim();
      if (title === "") return;
      input.value = "";
      try {
        await tasks.doc().set({ title, status: "todo", assignee: null }, { ifVersion: null });
        say(`Added “${title}”.`);
      } catch (error) {
        if (input.value === "") input.value = title;
        sayProblem(error);
        return;
      }
      await saveDraft().catch(() => {});
    });
    form.hidden = false;
  };

  if (canEdit) {
    const offeredInAnotherWindow = ({ code }) => code === "conflict";
    offerAsAssignee().catch((error) => {
      if (!offeredInAnotherWindow(error)) sayProblem(error);
    });
    await startEditing();
  } else {
    document.getElementById("viewing").hidden = false;
  }
}
