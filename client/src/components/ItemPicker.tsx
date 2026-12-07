import { useEffect, useState, type KeyboardEvent } from 'react';
import { api, qs, type ItemRow, type Page } from '../api';

/**
 * Type-ahead over the server-side item search. Pressing Enter on an exact SKU selects it straight
 * away, which is how a USB barcode scanner (it "types" the code and presses Enter) behaves.
 */
export function ItemPicker({ onPick, autoFocus }: { onPick: (item: ItemRow) => void; autoFocus?: boolean }) {
  const [text, setText] = useState('');
  const [options, setOptions] = useState<ItemRow[]>([]);
  const [active, setActive] = useState(0);

  useEffect(() => {
    const term = text.trim();
    if (!term) return setOptions([]);
    let cancelled = false;
    const t = setTimeout(() => {
      api
        .get<Page<ItemRow>>(`/items${qs({ q: term, page_size: 8 })}`)
        .then((r) => {
          if (cancelled) return;
          setOptions(r.items);
          setActive(0);
        })
        .catch(() => {});
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [text]);

  const pick = (item: ItemRow) => {
    onPick(item);
    setText('');
    setOptions([]);
  };

  const onKeyDown = async (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') setActive((a) => Math.min(a + 1, options.length - 1));
    else if (e.key === 'ArrowUp') setActive((a) => Math.max(a - 1, 0));
    else if (e.key === 'Enter') {
      e.preventDefault();
      const term = text.trim().toUpperCase();
      const exact = options.find((o) => o.sku === term);
      if (exact) return pick(exact);
      if (options[active]) return pick(options[active]);
      // Scanner faster than the debounce: look the SKU up directly.
      const r = await api.get<Page<ItemRow>>(`/items${qs({ q: term, page_size: 8 })}`);
      const match = r.items.find((o) => o.sku === term) ?? (r.items.length === 1 ? r.items[0] : undefined);
      if (match) pick(match);
    } else if (e.key === 'Escape') setOptions([]);
  };

  return (
    <div className="picker">
      <input
        type="search"
        placeholder="Scan or type a SKU, or search by name"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        autoFocus={autoFocus}
        aria-label="Find item"
        role="combobox"
        aria-expanded={options.length > 0}
      />
      {options.length > 0 && (
        <ul className="picker-options" role="listbox">
          {options.map((o, i) => (
            <li
              key={o.id}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : ''}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(o);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="mono">{o.sku}</span> {o.name}
              <span className="muted small">
                {' '}
                · {o.on_hand} {o.unit}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
