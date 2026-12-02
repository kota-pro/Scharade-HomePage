import { normalizePersonSearch, setupPersonPicker } from "./groupPersonPicker";

export function setupRosterAccounts(form: HTMLFormElement) {
  const search = form.querySelector<HTMLInputElement>(
    "[data-roster-account-search]",
  )!;
  const filter = form.querySelector<HTMLSelectElement>(
    "[data-roster-account-filter]",
  )!;
  const count = form.querySelector<HTMLElement>("[data-roster-account-count]")!;
  const save = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const rows = [
    ...form.querySelectorAll<HTMLElement>("[data-roster-account-status]"),
  ].map((row) => {
    const {
      rosterAccountName,
      rosterRealName,
      rosterLineName,
      rosterAccountStatus,
    } = row.dataset;
    const picker = row.querySelector<HTMLElement>("[data-person-picker]")!;
    const select =
      picker.querySelector<HTMLSelectElement>("[data-roster-user]")!;
    const people = [...select.options]
      .filter((option) => option.value)
      .map((option) => ({ id: option.value, name: option.text }));
    setupPersonPicker(picker, people);
    return {
      row,
      select,
      names: [rosterAccountName, rosterRealName, rosterLineName].map((name) =>
        normalizePersonSearch(name ?? ""),
      ),
      state: rosterAccountStatus,
    };
  });
  const edited = new Set<HTMLSelectElement>();
  const eligible = ({ row, select }: (typeof rows)[number]) =>
    !row.hidden || edited.has(select);

  function applyFilters() {
    const query = normalizePersonSearch(search.value);
    const state = filter.value;
    let visible = 0;
    for (const account of rows) {
      const matchesState =
        state === "all" ||
        account.state === state ||
        (state === "unlinked" && account.state === "candidate");
      account.row.hidden =
        !matchesState || !account.names.some((name) => name.includes(query));
      if (!account.row.hidden) visible += 1;
    }
    count.textContent = !rows.length
      ? "表示するアカウントがありません。"
      : visible
        ? `${visible} / ${rows.length}人のアカウントを表示`
        : "一致するアカウントが見つかりません。";
    save.disabled = !rows.some(eligible);
  }

  for (const { select } of rows) {
    select.addEventListener("change", () => {
      edited.add(select);
    });
  }
  search.addEventListener("input", applyFilters);
  search.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.isComposing) event.preventDefault();
  });
  filter.addEventListener("change", applyFilters);
  applyFilters();
  return {
    bindings: () =>
      Object.fromEntries(
        rows
          .filter(eligible)
          .map(({ select }) => [select.dataset.rosterUser!, select.value]),
      ),
  };
}
