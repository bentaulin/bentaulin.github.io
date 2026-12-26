const TYPES = {
  wealth_entries: {
    title: "Formuesregistrering",
    fields: [
      { name: "entry_date", label: "Dato", type: "date", required: true },
      { name: "category", label: "Kategori", type: "text", required: true, maxLength: 80, placeholder: "For eksempel bolig eller fond" },
      { name: "amount", label: "Beløp i kroner", type: "number", required: true, min: -999999999999.99, max: 999999999999.99, step: 0.01 },
    ],
  },
  hikes: {
    title: "Turlogg",
    fields: [
      { name: "title", label: "Tur eller topp", type: "text", required: true, maxLength: 200 },
      { name: "location", label: "Sted", type: "text", maxLength: 200 },
      { name: "hike_date", label: "Dato", type: "date", required: true },
      { name: "elevation_m", label: "Høyde i meter", type: "number", min: 0, max: 10000, step: 1 },
      { name: "notes", label: "Notater", type: "textarea", maxLength: 2000 },
    ],
  },
  goals: {
    title: "Turmål",
    fields: [
      { name: "title", label: "Mål", type: "text", required: true, maxLength: 200 },
      { name: "target_date", label: "Frist eller måldato", type: "date", required: true },
      { name: "description", label: "Beskrivelse", type: "textarea", maxLength: 2000 },
    ],
  },
  tasks: {
    title: "Gjøremål",
    fields: [
      { name: "title", label: "Oppgave", type: "text", required: true, maxLength: 200 },
      { name: "due_date", label: "Frist", type: "date" },
      { name: "category", label: "Kategori", type: "text", maxLength: 80, placeholder: "For eksempel jobb eller fritid" },
    ],
  },
  countdowns: {
    title: "Nedtelling",
    fields: [
      { name: "title", label: "Hva ser du frem til?", type: "text", required: true, maxLength: 200 },
      { name: "target_date", label: "Dato", type: "date", required: true },
      { name: "description", label: "Beskrivelse", type: "textarea", maxLength: 2000 },
    ],
  },
  dashboard_links: {
    title: "Snarvei",
    fields: [
      { name: "label", label: "Navn", type: "text", required: true, maxLength: 80 },
      { name: "url", label: "Nettadresse (HTTPS)", type: "url", required: true, maxLength: 2000, placeholder: "https://eksempel.no" },
    ],
  },
};

const TABLE_NAMES = Object.keys(TYPES);
const dashboardData = Object.fromEntries(TABLE_NAMES.map((type) => [type, []]));
const editorDialog = document.getElementById("editor-dialog");
const editorForm = document.getElementById("editor-form");
const editorFields = document.getElementById("editor-fields");
const editorTitle = document.getElementById("editor-title");
const editorError = document.getElementById("editor-error");
const dashboardMessage = document.getElementById("dashboard-data-message");
const wealthAmount = document.getElementById("wealth-amount");
const toggleWealth = document.getElementById("toggle-wealth");
let amountsHidden = false;
let editingRecord = null;

const formatDate = (value, options = { day: "numeric", month: "short", year: "numeric" }) => {
  if (!value) return "Ingen dato";
  const date = new Date(`${value.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return "Ugyldig dato";
  return new Intl.DateTimeFormat("nb-NO", { ...options, timeZone: "Europe/Oslo" }).format(date);
};

const formatCurrency = (value) => new Intl.NumberFormat("nb-NO", {
  style: "currency",
  currency: "NOK",
  maximumFractionDigits: 2,
}).format(value);

function osloDateParts() {
  return Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/Oslo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date())
      .filter(({ type }) => type !== "literal")
      .map(({ type, value }) => [type, value]),
  );
}

function daysFromToday(value) {
  const today = osloDateParts();
  const todayUtc = Date.UTC(Number(today.year), Number(today.month) - 1, Number(today.day));
  const target = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(target.getTime())) return null;
  return Math.round((target.getTime() - todayUtc) / 86_400_000);
}

function setMessage(text, state = "info") {
  dashboardMessage.textContent = text;
  dashboardMessage.dataset.state = state;
  dashboardMessage.hidden = !text;
}

function setEditorError(text) {
  editorError.textContent = text;
  editorError.hidden = !text;
}

async function requestData(method = "GET", body) {
  const response = await fetch("/api/dashboard-data", {
    method,
    headers: {
      Accept: "application/json",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`Tjenesten svarte med HTTP ${response.status} og ugyldige data.`);
  }
  if (!response.ok) {
    if (response.status === 401) {
      window.location.assign("/login/?error=session");
    }
    throw new Error(payload.error ?? `Lagringstjenesten svarte med HTTP ${response.status}.`);
  }
  return payload;
}

function actionButton(label, action, type, id) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.dataset[action] = type;
  if (id) button.dataset.id = id;
  button.setAttribute("aria-label", `${label} ${TYPES[type].title.toLowerCase()}`);
  return button;
}

function makeActions(type, record) {
  const actions = document.createElement("div");
  actions.className = "row-actions";
  const edit = actionButton("Endre", "edit", type, record.id);
  const remove = actionButton("Slett", "delete", type, record.id);
  remove.setAttribute("aria-label", `Slett ${TYPES[type].title.toLowerCase()}`);
  actions.append(edit, remove);
  return actions;
}

function makeCopy(title, subtitle) {
  const copy = document.createElement("div");
  copy.className = "data-row-copy";
  const strong = document.createElement("strong");
  strong.textContent = title;
  copy.append(strong);
  if (subtitle) {
    const small = document.createElement("small");
    small.textContent = subtitle;
    copy.append(small);
  }
  return copy;
}

function makeRecordRow(type, record, title, subtitle, value) {
  const row = document.createElement("div");
  row.className = "data-row";
  row.append(makeCopy(title, subtitle));
  if (value) {
    const strong = document.createElement("strong");
    strong.className = "data-row-value";
    strong.textContent = value;
    row.append(strong);
  }
  row.append(makeActions(type, record));
  return row;
}

function renderWealth() {
  const entries = [...dashboardData.wealth_entries].sort((a, b) =>
    a.entry_date.localeCompare(b.entry_date) ||
    String(a.created_at).localeCompare(String(b.created_at)),
  );
  const latestByCategory = new Map();
  const history = [];
  let dateGroup = [];
  let groupDate = null;

  for (const entry of entries) {
    if (groupDate !== null && entry.entry_date !== groupDate) {
      for (const item of dateGroup) latestByCategory.set(item.category, Number(item.amount));
      history.push({ date: groupDate, total: [...latestByCategory.values()].reduce((sum, amount) => sum + amount, 0) });
      dateGroup = [];
    }
    groupDate = entry.entry_date;
    dateGroup.push(entry);
  }
  if (dateGroup.length) {
    for (const item of dateGroup) latestByCategory.set(item.category, Number(item.amount));
    history.push({ date: groupDate, total: [...latestByCategory.values()].reduce((sum, amount) => sum + amount, 0) });
  }

  const total = [...latestByCategory.values()].reduce((sum, amount) => sum + amount, 0);
  wealthAmount.textContent = entries.length
    ? amountsHidden ? "••••••" : formatCurrency(total)
    : "—";
  toggleWealth.setAttribute("aria-pressed", String(amountsHidden));
  toggleWealth.setAttribute("aria-label", amountsHidden ? "Vis beløpet" : "Skjul beløpet");
  const eyeIcon = document.getElementById("eye-icon");
  eyeIcon.innerHTML = amountsHidden
    ? '<path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8" /><path d="M9.9 5.2A10.7 10.7 0 0 1 12 5c6.4 0 10 7 10 7a15.7 15.7 0 0 1-3.1 3.9M6.6 6.6C3.7 8.4 2 12 2 12s3.6 7 10 7a10 10 0 0 0 4.1-.9" />'
    : '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7Z" /><circle cx="12" cy="12" r="3" />';

  const trend = document.getElementById("wealth-trend");
  if (history.length > 1) {
    const change = history.at(-1).total - history[0].total;
    trend.textContent = `Utvikling: ${change > 0 ? "+" : ""}${formatCurrency(change)} siden første registrering`;
  } else {
    trend.textContent = entries.length ? "Registrer flere datoer for å se utviklingen" : "Utvikling vises når du registrerer verdier";
  }
  document.getElementById("wealth-last-date").textContent = entries.length
    ? formatDate(entries.at(-1).entry_date)
    : "—";

  const chartWrap = document.getElementById("wealth-chart-wrap");
  const chartLine = document.getElementById("wealth-chart-line");
  const chartFill = document.getElementById("wealth-chart-fill");
  const chartPoint = document.getElementById("wealth-chart-point");
  chartWrap.hidden = !history.length;
  document.querySelector(".chart-labels").hidden = !history.length;
  if (history.length) {
    const values = history.map(({ total: value }) => value);
    const low = Math.min(...values);
    const high = Math.max(...values);
    const range = high - low || Math.max(Math.abs(high) * 0.1, 1);
    const points = history.map(({ total: value }, index) => {
      const x = history.length === 1 ? 310 : 10 + (index * 600) / (history.length - 1);
      const y = 112 - ((value - low) / range) * 94;
      return [x, y];
    });
    const pointString = points.map(([x, y]) => `${x},${y}`).join(" ");
    chartLine.setAttribute("points", pointString);
    chartFill.setAttribute("points", `0,138 ${pointString} 620,138`);
    chartPoint.setAttribute("cx", String(points.at(-1)[0]));
    chartPoint.setAttribute("cy", String(points.at(-1)[1]));
    document.getElementById("wealth-chart-start").textContent = formatDate(history[0].date, { month: "short", year: "2-digit" });
    document.getElementById("wealth-chart-end").textContent = formatDate(history.at(-1).date, { month: "short", year: "2-digit" });
  }

  const container = document.getElementById("wealth-entries");
  container.replaceChildren();
  [...dashboardData.wealth_entries]
    .sort((a, b) => b.entry_date.localeCompare(a.entry_date) || String(b.created_at).localeCompare(String(a.created_at)))
    .forEach((entry) => {
      container.append(makeRecordRow(
        "wealth_entries",
        entry,
        entry.category,
        formatDate(entry.entry_date),
        amountsHidden ? "••••••" : formatCurrency(Number(entry.amount)),
      ));
    });
}

function renderGoals() {
  const container = document.getElementById("goals-list");
  container.replaceChildren();
  dashboardData.goals.forEach((goal) => {
    container.append(makeRecordRow(
      "goals",
      goal,
      goal.title,
      `${formatDate(goal.target_date)}${goal.description ? ` · ${goal.description}` : ""}`,
    ));
  });
}

function renderHikes() {
  const container = document.getElementById("hikes-list");
  container.replaceChildren();
  dashboardData.hikes.forEach((hike) => {
    const details = [
      formatDate(hike.hike_date),
      hike.location,
      hike.elevation_m === null ? null : `${hike.elevation_m} moh.`,
      hike.notes,
    ].filter(Boolean).join(" · ");
    container.append(makeRecordRow("hikes", hike, hike.title, details));
  });
}

function renderTasks() {
  const container = document.getElementById("todo-list");
  container.replaceChildren();
  const tasks = [...dashboardData.tasks].sort((a, b) =>
    Number(a.completed) - Number(b.completed) ||
    (a.due_date ?? "9999-12-31").localeCompare(b.due_date ?? "9999-12-31"),
  );
  for (const task of tasks) {
    const row = document.createElement("div");
    row.className = `todo-item${task.completed ? " is-done" : ""}`;
    const check = document.createElement("button");
    check.className = "todo-check";
    check.type = "button";
    check.dataset.toggleTask = task.id;
    check.textContent = task.completed ? "✓" : "";
    check.setAttribute("aria-pressed", String(task.completed));
    check.setAttribute("aria-label", `Marker «${task.title}» som ${task.completed ? "ikke utført" : "utført"}`);
    const copy = document.createElement("div");
    copy.className = "todo-copy";
    const title = document.createElement("strong");
    title.textContent = task.title;
    const subtitle = document.createElement("small");
    subtitle.textContent = task.category || "Gjøremål";
    copy.append(title, subtitle);
    row.append(check, copy);
    if (task.due_date) {
      const due = document.createElement("span");
      due.className = `due${!task.completed && daysFromToday(task.due_date) < 0 ? " urgent" : ""}`;
      const days = daysFromToday(task.due_date);
      due.textContent = days === 0 ? "I dag" : days === 1 ? "I morgen" : formatDate(task.due_date);
      row.append(due);
    }
    row.append(makeActions("tasks", task));
    container.append(row);
  }
}

function renderCountdowns() {
  const container = document.getElementById("countdown-list");
  container.replaceChildren();
  for (const item of dashboardData.countdowns) {
    const days = daysFromToday(item.target_date);
    const date = new Date(`${item.target_date}T12:00:00Z`);
    const dateBox = document.createElement("div");
    dateBox.className = "countdown-date";
    const day = document.createElement("strong");
    day.textContent = new Intl.DateTimeFormat("nb-NO", { day: "2-digit", timeZone: "Europe/Oslo" }).format(date);
    const month = document.createElement("span");
    month.textContent = new Intl.DateTimeFormat("nb-NO", { month: "short", timeZone: "Europe/Oslo" }).format(date).replace(".", "");
    dateBox.append(day, month);
    const copy = document.createElement("div");
    copy.className = "countdown-copy";
    const title = document.createElement("strong");
    title.textContent = item.title;
    const description = document.createElement("small");
    description.textContent = item.description || formatDate(item.target_date);
    copy.append(title, description);
    const daysBox = document.createElement("div");
    daysBox.className = "countdown-days";
    const number = document.createElement("strong");
    number.textContent = String(Math.abs(days));
    const label = document.createElement("span");
    label.textContent = days < 0 ? "dager siden" : days === 0 ? "i dag" : "dager igjen";
    daysBox.append(number, label);
    const row = document.createElement("div");
    row.className = "countdown-item";
    row.append(dateBox, copy, daysBox, makeActions("countdowns", item));
    container.append(row);
  }
}

function renderLinks() {
  const container = document.getElementById("shortcut-list");
  container.replaceChildren();
  for (const item of dashboardData.dashboard_links) {
    const entry = document.createElement("div");
    entry.className = "shortcut-entry";
    const link = document.createElement("a");
    link.className = "shortcut";
    link.href = item.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    const icon = document.createElement("span");
    icon.className = "shortcut-icon";
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = "↗";
    const label = document.createElement("span");
    label.className = "shortcut-label";
    label.textContent = item.label;
    link.append(icon, label);
    entry.append(link, makeActions("dashboard_links", item));
    container.append(entry);
  }
}

function renderDashboard() {
  renderWealth();
  renderGoals();
  renderHikes();
  renderTasks();
  renderCountdowns();
  renderLinks();
}

async function loadDashboardData() {
  try {
    const payload = await requestData();
    for (const type of TABLE_NAMES) {
      if (!Array.isArray(payload[type])) {
        throw new Error("Supabase returnerte et uventet dataformat.");
      }
      dashboardData[type] = payload[type];
    }
    renderDashboard();
    setMessage("");
    return true;
  } catch (error) {
    setMessage(error.message, "error");
    return false;
  }
}

function openEditor(type, record = null) {
  if (!TYPES[type]) return;
  editingRecord = record;
  editorForm.dataset.type = type;
  editorForm.dataset.id = record?.id ?? "";
  editorTitle.textContent = record ? `Endre ${TYPES[type].title.toLowerCase()}` : `Legg til ${TYPES[type].title.toLowerCase()}`;
  editorFields.replaceChildren();
  setEditorError("");

  for (const field of TYPES[type].fields) {
    const label = document.createElement("label");
    label.className = "editor-field";
    label.htmlFor = `field-${field.name}`;
    label.append(document.createTextNode(field.label));
    const input = document.createElement(field.type === "textarea" ? "textarea" : "input");
    input.id = `field-${field.name}`;
    input.name = field.name;
    if (field.type !== "textarea") input.type = field.type;
    input.required = Boolean(field.required);
    if (field.maxLength) input.maxLength = field.maxLength;
    if (field.min !== undefined) input.min = String(field.min);
    if (field.max !== undefined) input.max = String(field.max);
    if (field.step !== undefined) input.step = String(field.step);
    if (field.placeholder) input.placeholder = field.placeholder;
    input.value = record?.[field.name] ?? "";
    label.append(input);
    editorFields.append(label);
  }
  editorDialog.showModal();
  editorFields.querySelector("input, textarea")?.focus();
}

async function saveEditor(event) {
  event.preventDefault();
  setEditorError("");
  if (!editorForm.reportValidity()) return;

  const type = editorForm.dataset.type;
  const record = {};
  for (const field of TYPES[type].fields) {
    const input = editorForm.elements.namedItem(field.name);
    record[field.name] = field.type === "number"
      ? input.value === "" ? null : Number(input.value)
      : input.value.trim();
  }
  if (type === "tasks") record.completed = editingRecord?.completed ?? false;

  const id = editorForm.dataset.id;
  try {
    await requestData(id ? "PATCH" : "POST", {
      type,
      ...(id ? { id } : {}),
      record,
    });
    editorDialog.close();
    const loaded = await loadDashboardData();
    if (!loaded) setMessage("Registreringen ble lagret, men oversikten kunne ikke oppdateres. Last siden på nytt.", "error");
  } catch (error) {
    setEditorError(error.message);
  }
}

async function deleteRecord(type, id) {
  if (!window.confirm(`Vil du slette denne registreringen?`)) return;
  try {
    await requestData("DELETE", { type, id });
    if (!await loadDashboardData()) {
      setMessage("Registreringen ble slettet, men oversikten kunne ikke oppdateres. Last siden på nytt.", "error");
    }
  } catch (error) {
    setMessage(error.message, "error");
  }
}

async function toggleTask(id) {
  const task = dashboardData.tasks.find((item) => item.id === id);
  if (!task) return;
  try {
    await requestData("PATCH", {
      type: "tasks",
      id,
      record: {
        title: task.title,
        due_date: task.due_date,
        category: task.category,
        completed: !task.completed,
      },
    });
    if (!await loadDashboardData()) {
      setMessage("Oppgaven ble oppdatert, men oversikten kunne ikke lastes inn på nytt.", "error");
    }
  } catch (error) {
    setMessage(error.message, "error");
  }
}

document.querySelectorAll("[data-create]").forEach((button) => {
  button.addEventListener("click", () => openEditor(button.dataset.create));
});

document.addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.edit) {
    const record = dashboardData[button.dataset.edit]?.find((item) => item.id === button.dataset.id);
    if (record) openEditor(button.dataset.edit, record);
  } else if (button.dataset.delete) {
    deleteRecord(button.dataset.delete, button.dataset.id);
  } else if (button.dataset.toggleTask) {
    toggleTask(button.dataset.toggleTask);
  }
});

toggleWealth.addEventListener("click", () => {
  amountsHidden = !amountsHidden;
  renderWealth();
});

editorForm.addEventListener("submit", saveEditor);
document.getElementById("editor-cancel").addEventListener("click", () => editorDialog.close());
document.getElementById("editor-close").addEventListener("click", () => editorDialog.close());
editorDialog.addEventListener("click", (event) => {
  if (event.target === editorDialog) editorDialog.close();
});

loadDashboardData();
