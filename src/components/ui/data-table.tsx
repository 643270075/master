import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

export interface IDataTableColumn<T> {
  title: React.ReactNode;
  dataIndex?: keyof T | string;
  key?: string;
  fixed?: 'left' | 'right';
  width?: number | string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  render?: (value: any, record: T, index: number) => React.ReactNode;
}

export interface IDataTableProps<T> {
  columns: IDataTableColumn<T>[];
  dataSource: T[];
  rowKey: string | ((record: T) => string);
  loading?: boolean;
  onRow?: (record: T, index: number) => React.HTMLAttributes<HTMLTableRowElement>;
  scroll?: { x?: number | string; y?: number | string };
  pagination?: {
    pageSize?: number;
    showSizeChanger?: boolean;
    showTotal?: (total: number) => React.ReactNode;
  };
  emptyText?: React.ReactNode;
}

function DataTable<T>({
  columns,
  dataSource,
  rowKey,
  loading = false,
  onRow,
  scroll,
  pagination,
  emptyText = '暂无数据',
}: IDataTableProps<T>) {
  const initialPageSize = pagination?.pageSize ?? 10;
  const [pageSize, setPageSize] = useState(initialPageSize);
  const [current, setCurrent] = useState(1);

  const total = dataSource.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));

  useEffect(() => {
    setCurrent(1);
  }, [total, pageSize]);

  useEffect(() => {
    if (current > pageCount) setCurrent(pageCount);
  }, [current, pageCount]);

  const pageData = useMemo(() => {
    if (!pagination) return dataSource;
    const start = (current - 1) * pageSize;
    return dataSource.slice(start, start + pageSize);
  }, [dataSource, pagination, current, pageSize]);

  const getRowKey = (record: T, index: number) => {
    if (typeof rowKey === 'function') return rowKey(record);
    const value = (record as Record<string, unknown>)[rowKey];
    return value === undefined || value === null ? String(index) : String(value);
  };

  const getCellValue = (record: T, dataIndex?: string) => {
    if (!dataIndex) return undefined;
    return (record as Record<string, unknown>)[dataIndex];
  };

  return (
    <div className="w-full">
      <div className="w-full overflow-x-auto" style={{ overflowY: scroll?.y ? 'auto' : undefined, maxHeight: scroll?.y }}>
        <table
          className="w-full border-collapse text-sm"
          style={{ minWidth: scroll?.x ?? undefined }}
        >
          <thead>
            <tr className="border-b border-border bg-muted">
              {columns.map((column, columnIndex) => (
                <th
                  key={column.key ?? String(column.dataIndex ?? columnIndex)}
                  className="whitespace-nowrap px-4 py-3 text-left text-xs font-medium uppercase tracking-wider text-muted-foreground"
                  style={{ width: column.width }}
                >
                  {column.title}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pageData.map((record, rowIndex) => {
              const rowProps = onRow ? onRow(record, rowIndex) : {};
              return (
                <tr
                  key={getRowKey(record, rowIndex)}
                  {...rowProps}
                  className="border-b border-border transition-colors duration-150 last:border-b-0 hover:bg-accent"
                >
                  {columns.map((column, columnIndex) => {
                    const rawValue = getCellValue(record, column.dataIndex as string | undefined);
                    const content = column.render
                      ? column.render(rawValue, record, rowIndex)
                      : (rawValue as React.ReactNode);
                    return (
                      <td
                        key={column.key ?? String(column.dataIndex ?? columnIndex)}
                        className="whitespace-nowrap px-4 py-3"
                      >
                        {content}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
            {pageData.length === 0 && (
              <tr>
                <td colSpan={Math.max(1, columns.length)} className="px-4 py-10 text-center text-sm text-muted-foreground">
                  {loading ? '加载中...' : emptyText}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {pagination && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
          <div className="text-xs text-muted-foreground">
            {pagination.showTotal ? pagination.showTotal(total) : `共 ${total} 条`}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {pagination.showSizeChanger && (
              <Select
                value={String(pageSize)}
                onValueChange={(value) => {
                  setPageSize(Number(value) || initialPageSize);
                  setCurrent(1);
                }}
              >
                <SelectTrigger className="h-8 w-[92px] text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {[10, 20, 50].map((size) => (
                    <SelectItem key={size} value={String(size)}>
                      {size} 条/页
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <span className="mono-number text-xs text-muted-foreground">
              {current} / {pageCount}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 px-2"
              disabled={current <= 1}
              onClick={() => setCurrent((page) => Math.max(1, page - 1))}
              aria-label="上一页"
            >
              <ChevronLeftIcon className="size-4" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 px-2"
              disabled={current >= pageCount}
              onClick={() => setCurrent((page) => Math.min(pageCount, page + 1))}
              aria-label="下一页"
            >
              <ChevronRightIcon className="size-4" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export { DataTable };
