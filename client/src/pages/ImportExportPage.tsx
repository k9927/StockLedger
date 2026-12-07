import { useState, type ChangeEvent } from 'react';
import { api, type ImportReport } from '../api';
import { useAuth, useUser } from '../auth';
import { ErrorBanner, PageHeader } from '../components/ui';

const TEMPLATES = {
  items: 'sku,name,description,unit,reorder_level,category\nFAS-M10-60,Hex bolt M10 x 60 mm (box of 50),Zinc plated,box,10,Fasteners\n',
  receipts: 'sku,location,quantity,reference\nFAS-M8-50,WH-MAIN,20,PO-5001\nPPE-GLV-L,WH-MAIN,100,PO-5001\n',
};

function downloadText(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  a.click();
  URL.revokeObjectURL(url);
}

function Importer({ kind, title, help }: { kind: 'items' | 'receipts'; title: string; help: string }) {
  const { refreshAlerts } = useAuth();
  const [report, setReport] = useState<ImportReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-uploading the same file after fixing it
    if (!file) return;
    setBusy(true);
    setError(null);
    setReport(null);
    try {
      setReport(await api.postCsv<ImportReport>(`/import/${kind}`, await file.text()));
      refreshAlerts();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const rows = report ? (showAll ? report.rows : report.rows.filter((r) => r.status === 'failed')) : [];

  return (
    <section className="card">
      <h2>{title}</h2>
      <p className="muted small">{help}</p>
      <div className="actions">
        <label className="btn btn-primary">
          {busy ? 'Importing…' : 'Choose CSV file'}
          <input type="file" accept=".csv,text/csv" onChange={onFile} disabled={busy} hidden />
        </label>
        <button className="btn btn-ghost" onClick={() => downloadText(`${kind}-template.csv`, TEMPLATES[kind])}>
          Download template
        </button>
      </div>
      <ErrorBanner error={error} />
      {report && (
        <div className="report">
          <p>
            <strong>{report.imported}</strong> of {report.total_rows} rows imported
            {report.failed > 0 && (
              <>
                , <strong className="text-critical">{report.failed} failed</strong> (nothing else in the file was affected)
              </>
            )}
            .
          </p>
          <label className="checkbox small">
            <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> Show imported rows too
          </label>
          {rows.length > 0 && (
            <table className="table compact">
              <thead>
                <tr>
                  <th className="num">Line</th>
                  <th>SKU</th>
                  <th>Result</th>
                  <th>Detail</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.line}>
                    <td className="num">{r.line}</td>
                    <td className="mono">{r.key}</td>
                    <td>{r.status === 'imported' ? <span className="status status-good">✓ Imported</span> : <span className="status status-critical">✕ Failed</span>}</td>
                    <td>{r.message}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}

export function ImportExportPage() {
  const user = useUser();
  return (
    <>
      <PageHeader title="Import & export" subtitle="Bulk-load items or stock receipts from CSV. Valid rows are imported even when others fail; the report names each failed line and why." />
      <div className="two-col">
        {user.role === 'manager' && (
          <Importer
            kind="items"
            title="Import items"
            help="Columns: sku, name, description (optional), unit, reorder_level, category. Category must match an existing category by name. Existing SKUs are not overwritten."
          />
        )}
        <Importer
          kind="receipts"
          title="Import stock receipts"
          help={`Columns: sku, location (code or name), quantity, reference (optional). Each row is recorded as a receipt by you${
            user.role === 'staff' ? ', so only locations you are assigned to are accepted' : ''
          }.`}
        />
      </div>
      <section className="card">
        <h2>Export stock position</h2>
        <p className="muted small">Every item with its current on-hand quantity at each location and in total, calculated from the ledger at the moment you download.</p>
        <a className="btn" href="/api/export/stock-position.csv">
          Download CSV
        </a>
      </section>
    </>
  );
}
