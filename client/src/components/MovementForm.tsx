import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ApiError, api, type ItemDetail, type Location, type Movement, type MovementKind } from '../api';
import { useAuth, useUser } from '../auth';
import { useApi } from '../hooks';
import { ItemPicker } from './ItemPicker';
import { ErrorBanner, Field, fmtNum } from './ui';

interface Props {
  /** Fixed item (on an item page). Without it the form shows an item picker. */
  itemId?: number;
  onRecorded: (m: Movement) => void;
}

const KIND_HELP: Record<MovementKind, string> = {
  receipt: 'Stock arriving at a location (a delivery).',
  issue: 'Stock leaving a location (a sale, or use on a job).',
  transfer: 'Stock moving between two locations, recorded once for both ends.',
  adjustment: 'A correction after a count: found or lost stock. Needs a reason.',
};

/**
 * Records one movement. The form only offers what the user is allowed to do (staff see their own
 * locations and no adjustments), but the server checks every rule again, and its error is shown.
 */
export function MovementForm({ itemId: fixedItemId, onRecorded }: Props) {
  const user = useUser();
  const { refreshAlerts } = useAuth();
  const [pickedId, setPickedId] = useState<number | undefined>();
  const itemId = fixedItemId ?? pickedId;

  const { data: item, reload: reloadItem } = useApi<ItemDetail>(itemId ? `/items/${itemId}` : null);
  const { data: locs } = useApi<{ locations: Location[] }>('/locations');

  const kinds: MovementKind[] = user.role === 'manager' ? ['receipt', 'issue', 'transfer', 'adjustment'] : ['receipt', 'issue', 'transfer'];
  const [kind, setKind] = useState<MovementKind>('receipt');
  const [locationId, setLocationId] = useState('');
  const [toLocationId, setToLocationId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [direction, setDirection] = useState<'add' | 'remove'>('remove');
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const allLocations = locs?.locations ?? [];
  const myLocations = useMemo(
    () => (user.role === 'manager' ? allLocations : allLocations.filter((l) => user.locationIds.includes(l.id))),
    [allLocations, user],
  );
  // Default to the user's first location once locations load.
  useEffect(() => {
    if (!locationId && myLocations.length) setLocationId(String(myLocations[0].id));
  }, [myLocations, locationId]);

  const available = item?.stock_by_location.find((s) => String(s.location_id) === locationId)?.on_hand;
  const removes = kind === 'issue' || kind === 'transfer' || (kind === 'adjustment' && direction === 'remove');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!itemId) return setError('Choose an item first');
    setBusy(true);
    setError(null);
    setFieldErrors({});
    setSuccess(null);
    const qty = Number(quantity);
    try {
      const m = await api.post<Movement>('/movements', {
        item_id: itemId,
        kind,
        location_id: Number(locationId),
        to_location_id: kind === 'transfer' ? Number(toLocationId) || undefined : undefined,
        quantity: kind === 'adjustment' && direction === 'remove' ? -qty : qty,
        reason: kind === 'adjustment' ? reason : undefined,
        reference: reference || undefined,
      });
      setSuccess(`Recorded ${m.kind} of ${fmtNum(Math.abs(m.quantity))} ${m.unit} for ${m.sku}.`);
      setQuantity('');
      setReason('');
      setReference('');
      reloadItem();
      refreshAlerts();
      onRecorded(m);
    } catch (err) {
      setError((err as Error).message);
      if (err instanceof ApiError && err.details?.fields) setFieldErrors(err.details.fields);
    } finally {
      setBusy(false);
    }
  };

  if (locs && myLocations.length === 0) {
    return <div className="banner">You are not assigned to any location yet, so you cannot record movements. Ask a manager to assign you.</div>;
  }

  return (
    <form className="movement-form" onSubmit={submit}>
      {!fixedItemId && (
        <Field label="Item">
          {item ? (
            <div className="picked">
              <span>
                <span className="mono">{item.sku}</span> {item.name}
              </span>
              <button type="button" className="btn btn-ghost btn-small" onClick={() => setPickedId(undefined)}>
                Change
              </button>
            </div>
          ) : (
            <ItemPicker onPick={(i) => setPickedId(i.id)} autoFocus />
          )}
        </Field>
      )}
      {item?.archived_at && <div className="banner">This item is archived. Restore it before recording movements.</div>}

      <div className="segmented" role="radiogroup" aria-label="Movement kind">
        {kinds.map((k) => (
          <button
            type="button"
            key={k}
            role="radio"
            aria-checked={kind === k}
            className={kind === k ? 'active' : ''}
            onClick={() => {
              setKind(k);
              setError(null);
              setSuccess(null);
              setFieldErrors({});
            }}
          >
            {k[0].toUpperCase() + k.slice(1)}
          </button>
        ))}
      </div>
      <p className="muted small">{KIND_HELP[kind]}</p>

      <div className="form-row">
        <Field
          label={kind === 'transfer' ? 'From' : 'Location'}
          error={fieldErrors.location_id}
          hint={item && available !== undefined ? `${fmtNum(available)} ${item.unit} here now` : undefined}
        >
          <select value={locationId} onChange={(e) => setLocationId(e.target.value)} required>
            {myLocations.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </Field>
        {kind === 'transfer' && (
          <Field label="To" error={fieldErrors.to_location_id}>
            <select value={toLocationId} onChange={(e) => setToLocationId(e.target.value)} required>
              <option value="">Choose destination</option>
              {allLocations
                .filter((l) => String(l.id) !== locationId)
                .map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
            </select>
          </Field>
        )}
      </div>

      <div className="form-row">
        {kind === 'adjustment' && (
          <Field label="Direction">
            <select value={direction} onChange={(e) => setDirection(e.target.value as 'add' | 'remove')}>
              <option value="remove">Remove (lost, damaged, miscounted high)</option>
              <option value="add">Add (found, miscounted low)</option>
            </select>
          </Field>
        )}
        <Field
          label={`Quantity${item ? ` (${item.unit})` : ''}`}
          error={fieldErrors.quantity}
          hint={removes && available !== undefined && Number(quantity) > available ? `Only ${available} available — the server will refuse this` : undefined}
        >
          <input type="number" min={1} step={1} inputMode="numeric" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
        </Field>
        <Field label="Reference (optional)" hint="PO, delivery note or job number">
          <input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} />
        </Field>
      </div>

      {kind === 'adjustment' && (
        <Field label="Reason" error={fieldErrors.reason}>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Cycle count: two units found damaged" maxLength={500} required />
        </Field>
      )}

      <ErrorBanner error={error} />
      {success && (
        <div className="banner banner-success" role="status">
          {success}
        </div>
      )}
      <button className="btn btn-primary" disabled={busy || !itemId || Boolean(item?.archived_at)}>
        {busy ? 'Recording…' : `Record ${kind}`}
      </button>
    </form>
  );
}
