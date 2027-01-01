const table = document.querySelector("table");
const rows = [...table.rows].map((row) => [...row.cells].map(({ textContent }) => textContent));

const svg = (tag, attributes, ...children) => {
  const created = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) created.setAttribute(name, value);
  created.append(...children);
  return created;
};

const quarters = rows.slice(1).map(([name, revenue, orders]) => ({
  name,
  revenue: Number(revenue),
  orders: Number(orders.replaceAll(",", "")),
}));

const showFigures = () => {
  const latest = quarters.at(-1);
  const yearBefore = quarters.at(-5);
  const growth = latest.revenue / yearBefore.revenue - 1;
  const euros = new Intl.NumberFormat("en", { style: "currency", currency: "EUR" });
  const percent = new Intl.NumberFormat("en", { style: "percent", signDisplay: "always" });
  const figures = [
    ["Revenue", `€${latest.revenue}k`],
    [`Since ${yearBefore.name}`, percent.format(growth)],
    ["Orders", latest.orders.toLocaleString("en")],
    ["Average order", euros.format((latest.revenue * 1000) / latest.orders)],
  ];
  for (const [name, value] of figures) {
    const term = Object.assign(document.createElement("dt"), { textContent: name });
    const description = Object.assign(document.createElement("dd"), { textContent: value });
    const group = document.createElement("div");
    group.append(term, description);
    document.getElementById("figures").append(group);
  }
};

const drawChart = () => {
  const [width, height, quay, tallest] = [720, 340, 270, 180];
  const warehouseWidth = 72;
  const highest = Math.max(...quarters.map(({ revenue }) => revenue));
  const slot = width / quarters.length;

  const warehouses = quarters.map(({ name, revenue }, index) => {
    const center = slot * (index + 0.5);
    const left = center - warehouseWidth / 2;
    const wallHeight = (tallest * revenue) / highest;
    const top = quay - wallHeight;
    const floors = Math.floor((wallHeight - 46) / 28);
    const windows = Array.from({ length: floors * 2 }, (_, window) =>
      svg("rect", {
        class: "window",
        x: center + (window % 2 === 0 ? -24 : 8),
        y: top + 12 + Math.floor(window / 2) * 28,
        width: 16,
        height: 15,
        rx: 2,
      }),
    );
    return svg(
      "g",
      { class: "warehouse", role: "img", "aria-label": `${name}: ${revenue}` },
      svg("rect", { class: "wall", x: left, y: top, width: warehouseWidth, height: wallHeight }),
      svg("path", { class: "roof", d: `M${left - 6} ${top}L${center} ${top - 26}l42 26z` }),
      ...windows,
      svg("rect", { class: "roof", x: center - 11, y: quay - 28, width: 22, height: 28 }),
      svg("text", { class: "value", x: center, y: top - 36 }, String(revenue)),
      svg("text", { class: "quarter", x: center, y: quay + 44 }, name),
    );
  });

  const waves = [40, 300, 560].map((x) =>
    svg("path", { class: "wave", d: `M${x} ${quay + 60}q15-9 30 0t30 0` }),
  );
  document
    .getElementById("chart")
    .append(
      svg(
        "svg",
        { viewBox: `0 0 ${width} ${height}` },
        svg("circle", { class: "sun", cx: 70, cy: 54, r: 24 }),
        svg("rect", { class: "quay", x: 0, y: quay, width, height: 12 }),
        svg("rect", { class: "water", x: 0, y: quay + 12, width, height }),
        ...waves,
        ...warehouses,
      ),
    );
};

const copyTable = async () => {
  const status = document.getElementById("copied");
  try {
    await navigator.clipboard.writeText(rows.map((cells) => cells.join("\t")).join("\n"));
    status.textContent = "Copied.";
  } catch {
    getSelection().selectAllChildren(table);
    status.textContent = "Copying isn't allowed here, so the table is selected instead.";
  }
};

showFigures();
drawChart();
document.getElementById("copy").addEventListener("click", copyTable);
