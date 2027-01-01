const byId = (id) => document.getElementById(id);
const say = (text) => {
  byId("status").textContent = text;
};

const problems = {
  conflict: "Someone else changed that first. This is the latest.",
  forbidden: "You can't change these expenses.",
  "rate-limited": "That was a lot of changes at once. Wait a moment, then try again.",
};
const sayProblem = ({ code }) => say(problems[code] ?? "That wasn't saved. Try again.");

const element = (tag, properties, ...children) => {
  const created = Object.assign(document.createElement(tag), properties);
  created.append(...children);
  return created;
};

const euros = new Intl.NumberFormat("en", { style: "currency", currency: "EUR" });
const show = (cents) => euros.format(cents / 100);
const colors = ["#ffce47", "#b5a2ff", "#8fd0e6", "#7cc9a4", "#ef9229"];

/** Splits the total equally. The first people pay the cents that are left over. */
const balancesOf = (people, expenses) => {
  const total = expenses.reduce((sum, { cents }) => sum + cents, 0);
  return people.map((person, index) => {
    const paid = expenses
      .filter(({ paidBy }) => paidBy === person.id)
      .reduce((sum, { cents }) => sum + cents, 0);
    const share = Math.floor(total / people.length) + (index < total % people.length ? 1 : 0);
    return { ...person, paid, balance: paid - share };
  });
};

const paymentsFor = (balances) => {
  const left = new Map(balances.map(({ id, balance }) => [id, balance]));
  const payments = [];
  for (;;) {
    const ordered = balances.toSorted((a, b) => left.get(a.id) - left.get(b.id));
    const [from, to] = [ordered.at(0), ordered.at(-1)];
    const cents = Math.min(-left.get(from.id), left.get(to.id));
    if (cents <= 0) return payments;
    payments.push({ from, to, cents });
    left.set(from.id, left.get(from.id) + cents);
    left.set(to.id, left.get(to.id) - cents);
  }
};

const connect = async () => {
  try {
    const data = await diorama.use("data");
    if (data === null) say("Expenses need page data, which isn't offered here.");
    return data;
  } catch {
    say("The expenses can't be reached. Reload to try again.");
    return null;
  }
};

const start = (db) => {
  const canEdit = ["editor", "owner"].includes(db.user.role);
  let people;
  let expenses;
  let isIncomplete = false;

  const initial = ({ name, color }) => {
    const created = element("span", {
      className: "initial",
      ariaHidden: "true",
      textContent: [...new Intl.Segmenter().segment(name)][0]?.segment ?? "?",
    });
    created.style.setProperty("--color", color);
    return created;
  };

  const removeButton = ({ id, version, what }) => {
    const button = element("button", {
      type: "button",
      id: `remove-${id}`,
      className: "remove",
      ariaLabel: `Remove ${what}`,
      textContent: "×",
    });
    button.addEventListener("click", () => {
      say("");
      db.doc(`expenses/${id}`)
        .delete({ ifVersion: version })
        .then(() => say(`Removed “${what}”.`), sayProblem);
    });
    return button;
  };

  const render = () => {
    if (people === undefined || expenses === undefined) return;
    const focused = document.activeElement?.id;
    const balances = balancesOf(people, expenses);
    const total = expenses.reduce((sum, { cents }) => sum + cents, 0);
    byId("total").textContent = people.length
      ? `${show(total)} in all, ${show(total / people.length)} each`
      : "Add the people on the trip first.";
    if (isIncomplete)
      byId("total").append(` (only the first ${expenses.length} expenses are counted)`);

    const payments = people.length ? paymentsFor(balances) : [];
    byId("payments").replaceChildren(
      ...payments.map(({ from, to, cents }) =>
        element(
          "li",
          {},
          initial(from),
          element("span", { textContent: `${from.name} pays ${to.name}` }),
          " ",
          element("span", { className: "amount", textContent: show(cents) }),
        ),
      ),
      ...(payments.length ? [] : [element("li", { textContent: "Nobody owes anything." })]),
    );

    byId("people").replaceChildren(
      ...balances.map((person) =>
        element(
          "li",
          {},
          initial(person),
          element("span", { textContent: person.name }),
          element("span", { className: "amount", textContent: show(person.paid) }),
        ),
      ),
    );

    const nameOf = (id) => people.find((person) => person.id === id)?.name ?? "Someone";
    byId("expenses").replaceChildren(
      ...expenses.map((expense) =>
        element(
          "li",
          {},
          element(
            "span",
            { textContent: expense.what },
            element("small", { textContent: `Paid by ${nameOf(expense.paidBy)}` }),
          ),
          element("span", { className: "amount", textContent: show(expense.cents) }),
          ...(canEdit ? [removeButton(expense)] : []),
        ),
      ),
    );
    if (focused) (byId(focused) ?? byId("receipt-heading")).focus();
  };

  const offerPayers = () => {
    const payer = byId("add-expense").elements.paidBy;
    const chosen = payer.value;
    payer.replaceChildren(...people.map(({ id, name }) => new Option(name, id)));
    if (people.some(({ id }) => id === chosen)) payer.value = chosen;
  };

  const stopped = () => say("Live updates stopped. Reload to see the latest.");
  db.collection("people")
    .orderBy("$createdAt")
    .onSnapshot(({ docs }) => {
      people = docs.map(({ id, data }, index) => ({
        id,
        name: data.name,
        color: colors[index % colors.length],
      }));
      offerPayers();
      render();
    }, stopped);
  db.collection("expenses")
    .orderBy("$createdAt")
    .onSnapshot(({ docs, hasMore }) => {
      expenses = docs
        .filter(({ data }) => Number.isInteger(data.cents))
        .map(({ id, version, data }) => ({ ...data, id, version }));
      isIncomplete = hasMore;
      render();
    }, stopped);

  const addFrom = (form, collection, { toData, savedMessage }) => {
    form.hidden = !canEdit;
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const data = toData(form.elements);
      if (Object.values(data).includes("")) {
        say("Fill in every field first.");
        return;
      }
      const button = form.querySelector("button");
      button.disabled = true;
      try {
        await db.collection(collection).doc().set(data, { ifVersion: null });
        for (const input of form.querySelectorAll("input")) input.value = "";
        say(savedMessage(data));
      } catch (error) {
        sayProblem(error);
      }
      button.disabled = false;
    });
  };
  addFrom(byId("add-expense"), "expenses", {
    toData: ({ what, amount, paidBy }) => ({
      what: what.value.trim(),
      cents: Math.round(amount.valueAsNumber * 100),
      paidBy: paidBy.value,
    }),
    savedMessage: ({ what }) => `Added “${what}”.`,
  });
  addFrom(byId("add-person"), "people", {
    toData: ({ name }) => ({ name: name.value.trim() }),
    savedMessage: ({ name }) => `Added ${name}.`,
  });
};

const db = await connect();
if (db !== null) start(db);
