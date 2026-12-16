import { describe, expect, it } from "vitest";
import {
  applyAdminDataSet,
  beginAdminLoad,
  createAdminDataState,
  failAdminLoad,
  finishAdminLoad,
  selectAdminDataView,
} from "./admin-data";

type Row = { id: number; date: string };

function loaded(path: string, rows: Row[]) {
  return finishAdminLoad(beginAdminLoad(createAdminDataState<Row[]>(path), path), path, rows);
}

describe("admin data state", () => {
  it("hides the previous path data synchronously while a new path loads", () => {
    const stateA = loaded("date=A", [{ id: 1, date: "A" }]);

    // Before the effect for the new path begins, the view already hides A.
    expect(selectAdminDataView(stateA, "date=B")).toEqual({
      data: null,
      error: null,
      loading: true,
    });

    const stateB = beginAdminLoad(stateA, "date=B");

    expect(stateB).toEqual({
      path: "date=B",
      data: null,
      error: null,
      loading: true,
    });
    expect(selectAdminDataView(stateB, "date=B")).toEqual({
      data: null,
      error: null,
      loading: true,
    });
  });

  it("does not leak old path data when the new path errors", () => {
    const stateA = loaded("date=A", [{ id: 1, date: "A" }]);
    const loadingB = beginAdminLoad(stateA, "date=B");
    const failedB = failAdminLoad(loadingB, "date=B", "Не удалось загрузить данные.");

    expect(failedB).toEqual({
      path: "date=B",
      data: null,
      error: "Не удалось загрузить данные.",
      loading: false,
    });
    expect(selectAdminDataView(failedB, "date=B")).toEqual({
      data: null,
      error: "Не удалось загрузить данные.",
      loading: false,
    });
  });

  it("keeps current data during a same-path reload", () => {
    const state = loaded("date=A", [{ id: 1, date: "A" }]);
    const reloading = beginAdminLoad(state, "date=A");

    expect(reloading.path).toBe("date=A");
    expect(reloading.data).toEqual([{ id: 1, date: "A" }]);
    expect(reloading.loading).toBe(true);
    expect(reloading.error).toBeNull();

    const reloaded = finishAdminLoad(reloading, "date=A", [{ id: 2, date: "A" }]);
    expect(reloaded).toEqual({
      path: "date=A",
      data: [{ id: 2, date: "A" }],
      error: null,
      loading: false,
    });
  });

  it("applies manual value/updater updates only for the current path", () => {
    const state = loaded("date=A", [{ id: 1, date: "A" }]);

    const appended = applyAdminDataSet(state, "date=A", (rows) => [
      ...(rows ?? []),
      { id: 2, date: "A" },
    ]);
    expect(appended.data).toEqual([
      { id: 1, date: "A" },
      { id: 2, date: "A" },
    ]);

    const replaced = applyAdminDataSet(appended, "date=A", [{ id: 9, date: "A" }]);
    expect(replaced.data).toEqual([{ id: 9, date: "A" }]);

    expect(applyAdminDataSet(replaced, "date=B", [])).toBe(replaced);
  });
});
