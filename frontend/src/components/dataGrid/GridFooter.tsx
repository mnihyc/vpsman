import { ChevronLeft, ChevronRight } from "lucide-react";
import { IconButton, Select } from "../../ui/controls";
import { PAGE_SIZES } from "./gridState";

export function GridFooter({
  canNext,
  canPrevious,
  controlId,
  defaultPageSize,
  onPageChange,
  onPageSizeChange,
  pageIndex,
  pageSize,
  shown,
  title,
  total,
}: {
  canNext: boolean;
  canPrevious: boolean;
  controlId: string;
  defaultPageSize: number;
  onPageChange: (index: number) => void;
  onPageSizeChange: (size: number) => void;
  pageIndex: number;
  pageSize: number;
  /** Rows on the current page. */
  shown: number;
  title: string;
  total: number;
}) {
  const first = pageIndex * pageSize + 1;
  const last = Math.min(pageIndex * pageSize + shown, total);
  const sizes = [...new Set([defaultPageSize, pageSize, ...PAGE_SIZES])].sort(
    (left, right) => left - right,
  );
  return (
    <div className="gridFooter">
      <span className="muted num">
        {first.toLocaleString()}–{last.toLocaleString()} of{" "}
        {total.toLocaleString()}
      </span>
      <span className="toolbarSpacer" />
      <label className="gridPageSize">
        <span className="muted">Rows</span>
        <Select
          aria-label={`${title}: rows per page`}
          controlSize="sm"
          id={`${controlId}-page-size`}
          onChange={(event) => onPageSizeChange(Number(event.target.value))}
          options={sizes.map((size) => ({
            label: String(size),
            value: String(size),
          }))}
          value={String(pageSize)}
        />
      </label>
      <IconButton
        disabled={!canPrevious}
        icon={ChevronLeft}
        label="Previous page"
        onClick={() => onPageChange(pageIndex - 1)}
        size="sm"
      />
      <span className="num">
        {pageIndex + 1} / {Math.max(1, Math.ceil(total / pageSize))}
      </span>
      <IconButton
        disabled={!canNext}
        icon={ChevronRight}
        label="Next page"
        onClick={() => onPageChange(pageIndex + 1)}
        size="sm"
      />
    </div>
  );
}
