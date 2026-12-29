const table = document.querySelector("table");
const rows = [...table.rows].map((row) => [...row.cells].map(({ textContent }) => textContent));

const svg = (tag, attributes, ...children) => {
  const created = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) created.setAttribute(name, value);
  created.append(...children);
  return created;
};

const drawChart = () => {
  const quarters = rows.slice(1).map(([name, revenue]) => ({ name, revenue: Number(revenue) }));
  const width = 440;
  const plot = { left: 36, top: 24, bottom: 200 };
  const gridStep = 100;
  const highest = Math.ceil(Math.max(...quarters.map(({ revenue }) => revenue)) / gridStep);
  const y = (value) => plot.bottom - ((plot.bottom - plot.top) * value) / (highest * gridStep);
  const slot = (width - plot.left) / quarters.length;
  const barWidth = 24;
  const radius = 4;

  const gridlines = Array.from({ length: highest + 1 }, (_, index) => {
    const value = index * gridStep;
    return [
      svg("line", { class: "gridline", x1: plot.left, x2: width, y1: y(value), y2: y(value) }),
      svg("text", { x: plot.left - 8, y: y(value) + 4, "text-anchor": "end" }, String(value)),
    ];
  });

  const bars = quarters.map(({ name, revenue }, index) => {
    const center = plot.left + slot * (index + 0.5);
    const [left, right, top] = [center - barWidth / 2, center + barWidth / 2, y(revenue)];
    const [quarter, year] = name.split(" ");
    return svg(
      "g",
      { class: "bar", tabindex: 0, role: "img", "aria-label": `${name}: ${revenue}` },
      svg("rect", { x: center - slot / 2, y: 0, width: slot, height: plot.bottom }),
      svg("path", {
        d: `M${left} ${plot.bottom}V${top + radius}q0-${radius} ${radius}-${radius}H${right - radius}q${radius} 0 ${radius} ${radius}V${plot.bottom}Z`,
      }),
      svg(
        "text",
        { class: "value", x: center, y: top - 6, "text-anchor": "middle" },
        String(revenue),
      ),
      svg("text", { x: center, y: plot.bottom + 18, "text-anchor": "middle" }, quarter),
      svg("text", { x: center, y: plot.bottom + 34, "text-anchor": "middle" }, year),
    );
  });

  document
    .getElementById("chart")
    .append(
      svg(
        "svg",
        { viewBox: `0 0 ${width} ${plot.bottom + 40}`, "font-size": 13 },
        ...gridlines.flat(),
        ...bars,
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

drawChart();
document.getElementById("copy").addEventListener("click", copyTable);
