"use client";

import {
  createColumnHelper, createSortedRowModel, rowSortingFeature, sortFn_alphanumeric, tableFeatures, useTable,
} from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ArrowDown, ArrowUp, Plus, Search, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ClipboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { isValidEmail, normalizeEmail, type RecipientRow, type RecipientTable } from "@/lib/recipients";
import { cn, formatCount, plural } from "@/lib/utils";

interface GridRow { id: string; cells: RecipientRow }
interface ActiveCell { row: number; column: number }

const features = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric },
});
const helper = createColumnHelper<typeof features, GridRow>();

const ROW_HEIGHT = 34;
const COLUMN_WIDTH = 190;
const LEAD_WIDTH = 72;

let nextId = 0;
const newId = () => `r${(nextId += 1)}`;

const parseClipboardGrid = (text: string) =>
  text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n").map((line) => line.split("\t"));

export interface KeyCheck {
  problem?: string;
  /** The value duplicates are compared on. */
  key?: string;
}

const checkEmail = (raw: string): KeyCheck => {
  if (!raw) return { problem: "Missing email" };
  if (!isValidEmail(raw)) return { problem: "Not a valid email" };
  return { key: normalizeEmail(raw) };
};

function SheetGrid({ columns, rows, setRows, emailColumn, checkKey }: {
  columns: string[];
  rows: GridRow[];
  setRows: (update: (rows: GridRow[]) => GridRow[]) => void;
  emailColumn: string | null;
  checkKey: (raw: string) => KeyCheck;
}) {
  const [query, setQuery] = useState("");
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [active, setActive] = useState<ActiveCell | null>(null);
  const [editing, setEditing] = useState<{ value: string } | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  const problems = useMemo(() => {
    const found = new Map<string, string>();
    if (!emailColumn) return found;
    const seen = new Set<string>();
    for (const row of rows) {
      const raw = (row.cells[emailColumn] ?? "").trim();
      const { problem, key } = checkKey(raw);
      if (problem) found.set(row.id, problem);
      else if (key && seen.has(key)) found.set(row.id, "Duplicate");
      else if (key) seen.add(key);
    }
    return found;
  }, [rows, emailColumn, checkKey]);

  const data = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (problemsOnly && !problems.has(row.id)) return false;
      if (!needle) return true;
      return columns.some((column) => row.cells[column]?.toLowerCase().includes(needle));
    });
  }, [rows, query, problemsOnly, problems, columns]);

  const tableColumns = useMemo(
    () => helper.columns(columns.map((column) => helper.accessor((row) => row.cells[column] ?? "", { id: column, header: column, sortFn: "alphanumeric" }))),
    [columns],
  );
  const table = useTable({ features, columns: tableColumns, data, getRowId: (row) => row.id, enableSortingRemoval: true });
  const visible = table.getRowModel().rows;

  const scrollRef = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: visible.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_HEIGHT,
    overscan: 12,
  });

  const moveTo = useCallback((row: number, column: number) => {
    const next = {
      row: Math.max(0, Math.min(visible.length - 1, row)),
      column: Math.max(0, Math.min(columns.length - 1, column)),
    };
    setActive(next);
    virtualizer.scrollToIndex(next.row, { align: "auto" });
    const scroller = scrollRef.current;
    if (scroller) {
      const left = LEAD_WIDTH + next.column * COLUMN_WIDTH;
      if (left < scroller.scrollLeft + LEAD_WIDTH) scroller.scrollLeft = left - LEAD_WIDTH;
      else if (left + COLUMN_WIDTH > scroller.scrollLeft + scroller.clientWidth) {
        scroller.scrollLeft = left + COLUMN_WIDTH - scroller.clientWidth;
      }
    }
  }, [visible.length, columns.length, virtualizer]);

  const writeCell = (id: string, column: string, value: string) => {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, cells: { ...row.cells, [column]: value } } : row)));
  };

  const commit = () => {
    if (active && editing) {
      const row = visible[active.row];
      if (row) writeCell(row.original.id, columns[active.column], editing.value);
    }
    setEditing(null);
    gridRef.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!active) return;
    const { row, column } = active;
    if (editing) {
      if (event.key === "Enter" || event.key === "Tab") {
        event.preventDefault();
        commit();
        if (event.key === "Enter") moveTo(row + (event.shiftKey ? -1 : 1), column);
        else moveTo(row, column + (event.shiftKey ? -1 : 1));
      } else if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        setEditing(null);
        gridRef.current?.focus();
      }
      return;
    }
    const current = visible[row]?.original;
    switch (event.key) {
      case "ArrowDown": event.preventDefault(); moveTo(row + 1, column); break;
      case "ArrowUp": event.preventDefault(); moveTo(row - 1, column); break;
      case "ArrowLeft": event.preventDefault(); moveTo(row, column - 1); break;
      case "ArrowRight": event.preventDefault(); moveTo(row, column + 1); break;
      case "Tab": event.preventDefault(); moveTo(row, column + (event.shiftKey ? -1 : 1)); break;
      case "Enter":
      case "F2":
        event.preventDefault();
        if (current) setEditing({ value: current.cells[columns[column]] ?? "" });
        break;
      case "Delete":
      case "Backspace":
        event.preventDefault();
        if (current) writeCell(current.id, columns[column], "");
        break;
      default:
        if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
          event.preventDefault();
          setEditing({ value: event.key });
        }
    }
  };

  /** Pasting a block from Excel fills cells from the active one, adding rows if it runs past the end. */
  const onPaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (!active || editing) return;
    const block = parseClipboardGrid(event.clipboardData.getData("text/plain"));
    if (!block.length) return;
    event.preventDefault();
    const targets = visible.slice(active.row).map((row) => row.original.id);
    setRows((current) => {
      const updates = new Map<string, string[]>();
      const extras: GridRow[] = [];
      block.forEach((cells, index) => {
        if (targets[index]) updates.set(targets[index], cells);
        else {
          const row: GridRow = { id: newId(), cells: Object.fromEntries(columns.map((c) => [c, ""])) };
          cells.forEach((value, offset) => {
            const column = columns[active.column + offset];
            if (column) row.cells[column] = value.trim();
          });
          extras.push(row);
        }
      });
      const merged = current.map((row) => {
        const cells = updates.get(row.id);
        if (!cells) return row;
        const next = { ...row.cells };
        cells.forEach((value, offset) => {
          const column = columns[active.column + offset];
          if (column) next[column] = value.trim();
        });
        return { ...row, cells: next };
      });
      return [...merged, ...extras];
    });
  };

  const addRow = () => {
    setQuery("");
    setProblemsOnly(false);
    table.resetSorting();
    const row: GridRow = { id: newId(), cells: Object.fromEntries(columns.map((c) => [c, ""])) };
    setRows((current) => [...current, row]);
    pendingAdd.current = true;
  };
  const pendingAdd = useRef(false);
  useEffect(() => {
    if (pendingAdd.current && visible.length > 0) {
      pendingAdd.current = false;
      moveTo(visible.length - 1, 0);
      setEditing({ value: "" });
    }
  }, [visible.length, moveTo]);

  const deleteSelected = () => {
    setRows((current) => current.filter((row) => !selected.has(row.id)));
    setSelected(new Set());
    setActive(null);
    setEditing(null);
  };

  const allVisibleSelected = visible.length > 0 && visible.every((row) => selected.has(row.original.id));
  const toggleAll = () => {
    setSelected((current) => {
      const next = new Set(current);
      for (const row of visible) {
        if (allVisibleSelected) next.delete(row.original.id);
        else next.add(row.original.id);
      }
      return next;
    });
  };

  const width = LEAD_WIDTH + columns.length * COLUMN_WIDTH;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-2.5">
        <div className="relative w-full sm:w-64">
          <Search className="absolute left-2.5 top-2.5 size-4 text-muted" />
          <Input aria-label="Search recipients" className="pl-8" placeholder="Search" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
        <Button variant={problemsOnly ? "primary" : "outline"} onClick={() => setProblemsOnly((on) => !on)} disabled={problems.size === 0 && !problemsOnly}>
          {plural(problems.size, "problem")}
        </Button>
        <div className="ml-auto flex items-center gap-2">
          {selected.size > 0 && (
            <Button variant="outline" onClick={deleteSelected}><Trash2 /> Delete {plural(selected.size, "row")}</Button>
          )}
          <Button variant="outline" onClick={addRow}><Plus /> Add row</Button>
        </div>
      </div>

      <div
        ref={gridRef}
        role="grid"
        aria-label="Recipients"
        aria-rowcount={visible.length + 1}
        aria-colcount={columns.length}
        tabIndex={0}
        onFocus={() => { if (visible.length) setActive((current) => current ?? { row: 0, column: 0 }); }}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        className="flex min-h-0 flex-1 flex-col outline-none"
      >
        <div ref={scrollRef} className="min-h-[150px] overflow-auto" style={{ height: 37 + Math.max(visible.length, 3) * ROW_HEIGHT + 2, maxHeight: "calc(100dvh - 230px)" }}>
          <div style={{ width, minWidth: "100%" }}>
            <div role="row" className="sticky top-0 z-10 flex h-9 border-b border-line bg-canvas text-[13px] font-medium">
              <div className="sticky left-0 z-10 flex items-center gap-2 border-r border-line bg-canvas pl-3" style={{ width: LEAD_WIDTH }}>
                <input type="checkbox" aria-label="Select all rows" checked={allVisibleSelected} onChange={toggleAll} className="accent-brand" />
              </div>
              {table.getHeaderGroups()[0]?.headers.map((header) => {
                const direction = header.column.getIsSorted();
                return (
                  <button
                    key={header.id}
                    type="button"
                    role="columnheader"
                    aria-sort={direction === "asc" ? "ascending" : direction === "desc" ? "descending" : "none"}
                    onClick={header.column.getToggleSortingHandler()}
                    className="flex items-center justify-between gap-1 border-r border-line px-2.5 text-left hover:bg-line"
                    style={{ width: COLUMN_WIDTH }}
                  >
                    <span className="truncate">{header.column.id}{header.column.id === emailColumn ? " (send to)" : ""}</span>
                    {direction === "asc" && <ArrowUp className="size-3.5 shrink-0" />}
                    {direction === "desc" && <ArrowDown className="size-3.5 shrink-0" />}
                  </button>
                );
              })}
            </div>
            {visible.length === 0 ? (
              <p className="px-5 py-10 text-sm text-muted">{rows.length === 0 ? "No recipients yet. Add a row, or paste from Excel." : "No rows match."}</p>
            ) : (
              <div className="relative" style={{ height: virtualizer.getTotalSize() }}>
                {virtualizer.getVirtualItems().map((item) => {
                  const row = visible[item.index];
                  const { id, cells } = row.original;
                  const problem = problems.get(id);
                  return (
                    <div
                      key={id}
                      role="row"
                      aria-rowindex={item.index + 2}
                      className="absolute left-0 flex w-full border-b border-line text-sm"
                      style={{ height: ROW_HEIGHT, transform: `translateY(${item.start}px)` }}
                    >
                      <div className="sticky left-0 z-[1] flex items-center gap-2 border-r border-line bg-canvas pl-3 text-xs text-muted" style={{ width: LEAD_WIDTH }}>
                        <input
                          type="checkbox"
                          aria-label={`Select row ${item.index + 1}`}
                          checked={selected.has(id)}
                          onChange={() => setSelected((current) => {
                            const next = new Set(current);
                            if (next.has(id)) next.delete(id);
                            else next.add(id);
                            return next;
                          })}
                          className="accent-brand"
                        />
                        {item.index + 1}
                      </div>
                      {columns.map((column, columnIndex) => {
                        const isActive = active?.row === item.index && active.column === columnIndex;
                        const bad = problem && column === emailColumn;
                        return (
                          <div
                            key={column}
                            role="gridcell"
                            aria-colindex={columnIndex + 1}
                            title={bad ? problem : undefined}
                            onMouseDown={(event) => {
                              if (editing && !isActive) commit();
                              if (!isActive) event.preventDefault();
                              setActive({ row: item.index, column: columnIndex });
                              gridRef.current?.focus();
                            }}
                            onDoubleClick={() => setEditing({ value: cells[column] ?? "" })}
                            className={cn(
                              "relative flex items-center truncate border-r border-line bg-surface px-2.5",
                              bad && "bg-danger-soft text-danger",
                              isActive && "z-[2] outline outline-2 -outline-offset-2 outline-ink",
                            )}
                            style={{ width: COLUMN_WIDTH }}
                          >
                            {isActive && editing ? (
                              <input
                                autoFocus
                                aria-label={`Edit ${column}`}
                                value={editing.value}
                                onChange={(e) => setEditing({ value: e.target.value })}
                                onBlur={commit}
                                className="absolute inset-0 bg-surface px-2.5 outline outline-2 -outline-offset-2 outline-ink"
                              />
                            ) : (
                              <span className="truncate">{cells[column]}</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
      <p className="border-t border-line px-5 py-2 text-[13px] text-muted">
        {formatCount(visible.length)} of {plural(rows.length, "row")}. Type in any cell to edit. Paste a block from Excel to fill cells.
      </p>
    </div>
  );
}

export function SpreadsheetDialog({ open, onOpenChange, table, keyColumn, checkKey = checkEmail, hideColumn, listName, canUpdateList, onApply, onSave }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  table: RecipientTable;
  /** The column that decides whether a row can be sent to. */
  keyColumn: string | null;
  checkKey?: (raw: string) => KeyCheck;
  /** Hides a column here without touching its data, so a shared list keeps it. */
  hideColumn?: (column: string) => boolean;
  listName?: string;
  canUpdateList: boolean;
  onApply: (table: RecipientTable) => void;
  onSave: (table: RecipientTable, name: string) => Promise<void>;
}) {
  const [rows, setRowsState] = useState<GridRow[]>([]);
  const [columns, setColumns] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [newColumn, setNewColumn] = useState("");
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setRowsState(table.rows.map((cells) => ({ id: newId(), cells })));
    setColumns(table.columns.length ? table.columns : ["Email", "First Name", "Last Name"]);
    setDirty(false);
    setName(listName ?? "");
    setError("");
  }, [open, table, listName]);

  const setRows = useCallback((update: (rows: GridRow[]) => GridRow[]) => {
    setRowsState(update);
    setDirty(true);
  }, []);

  const visibleColumns = useMemo(() => (hideColumn ? columns.filter((column) => !hideColumn(column)) : columns), [columns, hideColumn]);

  const current = (): RecipientTable => ({ columns, rows: rows.map((row) => row.cells) });

  const save = async () => {
    if (!name.trim()) {
      setError("Name the list to save it.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onSave(current(), name.trim());
      setDirty(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The list was not saved.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        // Fits the table instead of filling the screen. Wide lists still scroll inside.
        className="max-w-[1120px]"
        style={{ width: `min(calc(100vw - 24px), ${Math.max(780, LEAD_WIDTH + visibleColumns.length * COLUMN_WIDTH + 2)}px)` }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          document.querySelector<HTMLElement>('[role="grid"]')?.focus();
        }}
      >
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-5 py-3.5 pr-14">
          <DialogTitle>Edit recipients</DialogTitle>
          <form
            className="flex items-center gap-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              const column = newColumn.trim();
              if (column && !columns.includes(column)) {
                setColumns((all) => [...all, column]);
                setDirty(true);
              }
              setNewColumn("");
            }}
          >
            <Input aria-label="New column name" placeholder="New column" className="h-8 w-32" value={newColumn} onChange={(e) => setNewColumn(e.target.value)} />
            <Button size="sm" type="submit" disabled={!newColumn.trim()}>Add column</Button>
          </form>
        </div>
        <SheetGrid columns={visibleColumns} rows={rows} setRows={setRows} emailColumn={keyColumn} checkKey={checkKey} />
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3">
          <Input aria-label="List name" className="w-full sm:w-60" placeholder="List name" value={name} onChange={(e) => setName(e.target.value)} />
          <Button onClick={save} disabled={saving}>{saving ? "Saving" : canUpdateList ? "Save to list" : "Save as new list"}</Button>
          {error && <p role="alert" className="text-sm text-danger">{error}</p>}
          <div className="ml-auto flex gap-2">
            <Button variant="ghost" onClick={() => onOpenChange(false)}>Discard changes</Button>
            <Button
              variant="primary"
              onClick={() => {
                onApply(current());
                onOpenChange(false);
              }}
            >
              {dirty ? "Use these recipients" : "Done"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
