import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, X } from 'lucide-react';

export interface SearchSelectOption {
  value: string;
  label: string;
  description?: string;
  searchText?: string;
}

export function SearchSelect({
  value,
  options,
  onChange,
  placeholder = '请选择',
  searchPlaceholder = '搜索…',
  ariaLabel,
  testId,
  inputTestId,
  menuClassName = '',
  className = '',
  disabled = false,
  allowClear = false,
  clearLabel = '全部',
  limit = 60,
  loading = false,
  onQueryChange,
}: {
  value: string;
  options: SearchSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  ariaLabel?: string;
  testId?: string;
  inputTestId?: string;
  menuClassName?: string;
  className?: string;
  disabled?: boolean;
  allowClear?: boolean;
  clearLabel?: string;
  limit?: number;
  loading?: boolean;
  onQueryChange?: (query: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const selected = options.find((option) => option.value === value) ?? null;
  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const source = needle
      ? options.filter((option) => {
          const haystack = `${option.label} ${option.value} ${option.description ?? ''} ${option.searchText ?? ''}`.toLowerCase();
          return haystack.includes(needle);
        })
      : options;
    return source.slice(0, limit);
  }, [options, query, limit]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  useEffect(() => {
    setActive((index) => Math.min(index, Math.max(0, filtered.length - 1)));
  }, [filtered.length]);

  function choose(option: SearchSelectOption) {
    onChange(option.value);
    setOpen(false);
    setQuery('');
  }

  function openMenu() {
    if (disabled) return;
    setOpen(true);
    setQuery('');
    setActive(0);
    onQueryChange?.('');
    window.setTimeout(() => inputRef.current?.focus(), 0);
  }

  return (
    <div
      ref={rootRef}
      className={`search-select${open ? ' open' : ''}${disabled ? ' disabled' : ''}${className ? ` ${className}` : ''}`}
      data-testid={testId}
    >
      <Search size={12} className="search-select-search-icon" />
      <input
        ref={inputRef}
        className="search-select-input"
        data-testid={inputTestId}
        role="combobox"
        aria-label={ariaLabel ?? placeholder}
        aria-expanded={open}
        aria-controls={testId ? `${testId}-menu` : undefined}
        autoComplete="off"
        disabled={disabled}
        value={open ? query : (selected?.label ?? value)}
        placeholder={open ? searchPlaceholder : placeholder}
        onFocus={openMenu}
        onClick={() => { if (!open) openMenu(); }}
        onChange={(event) => {
          const next = event.target.value;
          setQuery(next);
          if (!open) setOpen(true);
          setActive(0);
          onQueryChange?.(next);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            setOpen(false);
            setQuery('');
          } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            if (!open) openMenu();
            setActive((index) => Math.min(filtered.length - 1, index + 1));
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            setActive((index) => Math.max(0, index - 1));
          } else if (event.key === 'Enter') {
            event.preventDefault();
            if (open && filtered[active]) choose(filtered[active]);
          }
        }}
      />
      {allowClear && value ? (
        <button
          type="button"
          className="search-select-clear"
          aria-label={`清除${ariaLabel ?? ''}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onChange('')}
        >
          <X size={11} />
        </button>
      ) : (
        <button
          type="button"
          className="search-select-chevron"
          aria-label="打开选项"
          tabIndex={-1}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => { if (open) { setOpen(false); setQuery(''); } else openMenu(); }}
        >
          <ChevronDown size={12} />
        </button>
      )}
      {open ? (
        <div className={`search-select-menu${menuClassName ? ` ${menuClassName}` : ''}`} id={testId ? `${testId}-menu` : undefined} role="listbox">
          {allowClear ? (
            <button
              type="button"
              className={`search-select-option${value === '' ? ' selected' : ''}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => { onChange(''); setOpen(false); setQuery(''); }}
            >
              <span>{clearLabel}</span>
            </button>
          ) : null}
          {loading ? <div className="search-select-empty">正在搜索…</div> : null}
          {!loading && filtered.length ? filtered.map((option, index) => (
            <button
              type="button"
              role="option"
              aria-selected={option.value === value}
              key={option.value}
              className={`search-select-option${option.value === value ? ' selected' : ''}${index === active ? ' active' : ''}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(option)}
              onMouseEnter={() => setActive(index)}
            >
              <span>{option.label}</span>
              {option.description ? <small>{option.description}</small> : null}
            </button>
          )) : !loading ? <div className="search-select-empty">没有匹配选项</div> : null}
        </div>
      ) : null}
    </div>
  );
}
